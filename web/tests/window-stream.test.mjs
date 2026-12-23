import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadCache } from '../src/download-cache.mjs';
import { readWindow, windowStream } from '../src/window-stream.mjs';

const cutoff = '2026-12-01';
const ledger = {
  jobs: [{ id: '1', note: '₦400' }],
  customers: [{ id: '2' }],
  services: [],
  materials: [],
  payments: [],
  checkouts: [],
  historySummary: { cutoff },
};
function device() {
  const saved = new Map();
  const cache = (branch = 'main', now = 0) =>
    downloadCache(
      {
        get: (key) => saved.get(key),
        put: (key, value) => saved.set(key, value),
        clear: () => saved.clear(),
      },
      JSON.stringify([branch, cutoff]),
      now,
    );
  return { cache, saved };
}
const check = async () => {};
async function interrupt(cache) {
  await assert.rejects(
    readWindow(
      cache,
      cutoff,
      async (known) => {
        const text = await (await windowStream(ledger, known, '1', {})).text();
        return { data: new Response(text.slice(0, text.indexOf('"summary"'))) };
      },
      check,
    ),
    /interrupted/,
  );
}

test('resume only unchanged rows from the new authorized manifest after a disconnect', async () => {
  const { cache, saved } = device();
  await interrupt(cache());
  const updated = { ...ledger, customers: [], payments: [{ id: '3', label: '₦10' }] };
  const { data } = await readWindow(
    cache(),
    cutoff,
    async (known) => {
      assert.equal(known.length, 2);
      const response = await windowStream(updated, known, '2', {});
      const bytes = new Uint8Array(await response.arrayBuffer());
      assert.doesNotMatch(new TextDecoder().decode(bytes), /₦400/);
      return {
        data: new Response(
          new ReadableStream({
            start(controller) {
              for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
              controller.close();
            },
          }),
        ),
      };
    },
    check,
  );
  assert.deepEqual(data, { full: true, cursor: '2', ledger: updated });
  assert.equal(saved.size, 0);
});

test('expired, changed branch or damaged blocks are not advertised', async () => {
  for (const kind of ['expired', 'branch', 'damage']) {
    const { cache, saved } = device();
    await interrupt(cache());
    if (kind === 'damage') saved.get('window:0').reply[1][0].note = 'wrong';
    const next = cache(kind === 'branch' ? 'other' : 'main', kind === 'expired' ? 21600000 : 0);
    await readWindow(
      next,
      cutoff,
      async (known) => {
        assert.deepEqual(known, []);
        return { data: await windowStream(ledger, known, '3', {}) };
      },
      check,
    );
  }
});
test('reject altered blocks, wrong cutoff, and a lost session, preserving legacy JSON support', async () => {
  const { cache } = device();
  const json = { data: { ledger, full: true, cursor: '4' } };
  assert.deepEqual((await readWindow(cache(), cutoff, async () => json, check)).data, json.data);
  await assert.rejects(
    readWindow(cache(), '2026-01-01', async () => json, check),
    /window changed/,
  );
  await assert.rejects(
    readWindow(
      cache(),
      cutoff,
      async () => {
        const text = await (await windowStream(ledger, [], '4', {})).text();
        return { data: new Response(text.replace('₦400', '₦500')) };
      },
      check,
    ),
    /Incomplete repair/,
  );
  await interrupt(cache());
  const denied = { error: { message: 'access denied' } };
  assert.equal(await readWindow(cache(), cutoff, async () => denied, check), denied);
  let calls = 0;
  await assert.rejects(
    readWindow(
      cache(),
      cutoff,
      async (known) => ({ data: await windowStream(ledger, known, '5', {}) }),
      async () => {
        if (++calls === 2) throw Error('session changed');
      },
    ),
    /session changed/,
  );
});

test('stream verification in blocks with the original sale jobs and no duplicate repairs', async () => {
  const { streamChanges } = await import('../src/window-stream.mjs');
  const { normalizeLedger, normalizeSlimLedger } = await import('../src/materials.mjs');
  const { indexLedger, recoverLedger } = await import('../src/ledger-verification.mjs');
  const jobs = Array.from({ length: 800 }, (_, i) => ({ id: String(i), note: 'current', price: i }));
  const checkouts = jobs.map(({ id }) => ({
    id,
    jobsTrimmed: true,
    jobs: [{ id, note: 'at sale', $gone: ['price'] }],
  }));
  const raw = { ...ledger, jobs, checkouts, customers: [{ id: '2', createdAt: cutoff }] };
  const expected = normalizeLedger(raw);
  const slim = normalizeSlimLedger(raw);
  const response = streamChanges(slim, [], '10', {});
  assert.equal(response.headers.get('content-type'), 'application/json');
  const reply = await response.json();
  const restored = await recoverLedger({ blocks: new Map() }, reply, '0');
  assert.deepEqual(restored.ledger, expected);
  assert.ok(reply.changed.length > 6);
  const local = await indexLedger(expected);
  const same = await streamChanges(slim, [...local.blocks.keys()], '11', {}).json();
  assert.deepEqual(same.changed, []);
  assert.deepEqual((await recoverLedger(local, same, '10')).ledger, expected);
  assert.equal(slim.checkouts[0].jobsTrimmed, true);
});

test('cancel a partial repair before expanding later sales', async () => {
  const { streamChanges } = await import('../src/window-stream.mjs');
  let touched = false;
  const later = {
    id: 'late',
    get jobsTrimmed() {
      touched = true;
      return true;
    },
  };
  const response = streamChanges({ ...ledger, checkouts: [later] }, [], '5', {});
  const reader = response.body.getReader();
  await reader.read();
  await reader.read();
  await reader.cancel();
  assert.equal(touched, false);
});
