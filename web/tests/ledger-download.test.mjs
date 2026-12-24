import test from 'node:test';
import assert from 'node:assert/strict';
import { compactHistoryPage, trimHistory } from '../src/history-window.mjs';
import { normalizeLedger } from '../src/materials.mjs';
import { assembleLedger, readLedger } from '../src/ledger-download.mjs';
const core = { services: [], customers: [], materials: [] };
const ledger = { ...core, jobs: [], payments: [], checkouts: [], materialHistory: [] };
const read = (part) => ({
  cursor: part === 'core' ? '20' : '21',
  part,
  ledger: part === 'core' ? core : { [part]: [{ id: 'a' }] },
});
test('catches concurrent writes from the earliest cursor', async () => {
  const result = await assembleLedger((part, since) => {
    if (part) return read(part);
    assert.equal(since, '20');
    return { full: false, cursor: '24', ledger: { ...ledger, jobs: [{ id: 'a', version: 2 }] } };
  });
  assert.equal(result.full, true);
  assert.equal(result.cursor, '24');
  assert.deepEqual(result.ledger.jobs, [{ id: 'a', version: 2 }]);
  assert.equal(result.ledger.materialHistory.length, 1);
});
test('never installs incomplete or mismatched parts', async () => {
  await assert.rejects(
    assembleLedger((p) => (p === 'payments' ? read('jobs') : read(p))),
    /Incomplete/,
  );
  await assert.rejects(
    assembleLedger((p) => {
      if (p === 'checkouts') throw Error('offline');
      return read(p);
    }),
    /offline/,
  );
});
test('legacy full copy and permission resets replace the whole result', async () => {
  const fresh = { full: true, cursor: '25', ledger };
  assert.equal(await assembleLedger(() => fresh), fresh);
  assert.equal(await assembleLedger((p) => (p ? read(p) : fresh)), fresh);
});

test('compact standalone stock history per page and preserve concurrent corrections', async () => {
  const cutoff = '2026-12-01';
  const old = { changedAt: '2026-11-30', materialId: 'paper', note: 'stock' };
  const rows = [
    { ...old, id: 'a' },
    { ...old, id: 'b', action: 'material.stock_set' },
    { ...old, id: 'c', jobId: 'open' },
    { ...old, id: 'd', expenseId: 'bill' },
    { ...old, id: 'e', changedAt: '2026-11-30T23:01:00Z' },
    { ...old, id: 'f' },
  ];
  assert.equal(compactHistoryPage(rows, null), rows);
  const update = { ...old, id: 'a', changedAt: cutoff, note: 'corrected' };
  const client = {
    rpc() {
      const headers = {};
      return {
        setHeader(key, value) {
          headers[key] = value;
        },
        abortSignal() {
          const part = headers['x-psl-part'];
          const page = headers['x-psl-page'];
          const data = { part, cursor: '20', ledger: {} };
          if (!part) {
            data.full = false;
            data.ledger = { ...ledger, materialHistory: [update] };
          } else if (part === 'materialHistory') {
            data.page = page;
            data.next = page === 'start' ? 'older' : null;
            data.ledger.materialHistory = page === 'start' ? rows.slice(3) : rows.slice(0, 3);
          } else data.ledger = part === 'core' ? core : { [part]: [] };
          return { data };
        },
      };
    },
  };
  const pages = [];
  const result = await readLedger(client, 'shop', 'main', undefined, null, undefined, (page) => {
    pages.push(page.length);
    return compactHistoryPage(page, cutoff);
  });
  assert.deepEqual(pages, [3, 3]);
  const actual = result.ledger.materialHistory;
  assert.deepEqual(actual.slice(0, 5), [update, ...rows.slice(1, 5)]);
  assert.deepEqual(actual[5], { id: 'f', changedAt: old.changedAt });
  const full = await readLedger(client, 'shop', 'main');
  const trim = (copy) => trimHistory(normalizeLedger(copy.ledger), cutoff);
  assert.deepEqual(trim(result), trim(full));
  assert.equal(trim(result).dropped.materialHistory, 1);
});
