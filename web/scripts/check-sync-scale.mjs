// Run from web with node scripts/check-sync-scale.mjs [job count]. Local synthetic data only.
// Measures client processing and IndexedDB writes, excluding network and server latency.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const size = Number(process.argv[2] ?? 100000);
assert(Number.isSafeInteger(size) && size > 0);
const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const root = server.resolvedUrls.local[0];
  await page.route(root, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Sync benchmark</title>' }),
  );
  await page.goto(root);
  const session = await page.context().newCDPSession(page);
  let peak = 0;
  let sampling = false;
  const samples = setInterval(async () => {
    if (sampling) return;
    sampling = true;
    try {
      const { usedSize } = await session.send('Runtime.getHeapUsage');
      peak = Math.max(peak, usedSize);
    } finally {
      sampling = false;
    }
  }, 20);
  samples.unref();
  const results = await page.evaluate(async (count) => {
    const { mutateState } = await import('/src/storage.ts');
    const { emptyLedger } = await import('/src/domain.mjs');
    const { normalizeLedger } = await import('/src/materials.mjs');
    const { validateDownload, mergeChanges } = await import('/src/sync-delta.mjs');
    const scope = 'benchmark:synthetic';
    const job = (n) => ({ id: String(n), amount: 500, createdAt: '2025-01-01', description: 'Sample' });
    const history = JSON.stringify({
      full: true,
      cursor: '100',
      ledger: { ...emptyLedger(), jobs: Array.from({ length: count }, (_, i) => job(i)) },
    });
    const patch = JSON.stringify({
      full: false,
      cursor: '110',
      ledger: { ...emptyLedger(), jobs: [{ ...job(0), amount: 700 }, job(count)] },
    });
    const results = [];
    const put = IDBObjectStore.prototype.put;
    let writes = 0;
    let interrupt = false;
    IDBObjectStore.prototype.put = function (...args) {
      writes++;
      if (interrupt && writes === 2) throw Error('Injected failure');
      return put.apply(this, args);
    };
    for (const [step, payload] of [
      ['initial', history],
      ['interrupted', patch],
      ['correction', patch],
      ['retry', patch],
    ]) {
      writes = 0;
      const bytes = new TextEncoder().encode(payload).length;
      const start = performance.now();
      const reply = JSON.parse(payload);
      interrupt = step === 'interrupted';
      let state;
      try {
        state = await mutateState(scope, (current) => {
          validateDownload(reply, step === 'initial', current.syncCursor);
          const data = reply.full ? reply.ledger : mergeChanges(current.ledger, reply.ledger);
          return { ...current, ledger: normalizeLedger(data), syncCursor: reply.cursor };
        });
        if (interrupt) throw Error('Expected transaction to fail');
      } catch (error) {
        if (!interrupt || error.message !== 'Injected failure') throw error;
        const { readState } = await import('/src/storage.ts');
        state = await readState(scope);
        if (
          state.syncCursor !== '100' ||
          state.ledger.jobs[0].amount !== 500 ||
          state.ledger.jobs.length !== count
        )
          throw Error('Partial data or cursor persisted');
      }
      results.push({
        step,
        bytes,
        writes,
        ms: Math.round(performance.now() - start),
        heapMiB: Math.round(performance.memory.usedJSHeapSize / 1048576),
        jobs: state.ledger.jobs.length,
      });
    }
    return results;
  }, size);
  clearInterval(samples);
  console.log(
    'Sampled JS heap peak (MiB)',
    Math.max(Math.round(peak / 1048576), ...results.map((row) => row.heapMiB)),
  );
  console.table(results);
  assert.equal(results.at(-1).writes, 0);
  await page.reload();
  const saved = await page.evaluate(async () => {
    const { readState } = await import('/src/storage.ts');
    const state = await readState('benchmark:synthetic');
    return [state.ledger.jobs.length, state.ledger.jobs[0].amount, state.syncCursor];
  });
  assert.deepEqual(saved, [size + 1, 700, '110']);
} finally {
  await browser?.close();
  await server.close();
}
