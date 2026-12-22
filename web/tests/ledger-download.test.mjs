import test from 'node:test';
import assert from 'node:assert/strict';
import { assembleLedger } from '../src/ledger-download.mjs';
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
