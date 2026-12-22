import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FULL_SYNC_EVERY,
  verificationDue,
  mergeChanges,
  needsFullSync,
  sameCheckpoint,
  validateDownload,
} from '../src/sync-delta.mjs';

test('changed records replace theirs in place; new ones are added', () => {
  const ledger = {
    jobs: [
      { id: 'a', amount: 1 },
      { id: 'b', amount: 2 },
    ],
    customers: [{ id: 'c' }],
  };
  const next = mergeChanges(ledger, {
    jobs: [
      { id: 'b', amount: 5 },
      { id: 'd', amount: 7 },
    ],
    customers: [],
  });
  assert.deepEqual(next.jobs, [
    { id: 'a', amount: 1 },
    { id: 'b', amount: 5 },
    { id: 'd', amount: 7 },
  ]);
  assert.equal(next.customers, ledger.customers, 'untouched collections are kept as they are');
  assert.equal(ledger.jobs[1].amount, 2, 'the old copy is not changed');
});

test('a full download is needed at first, with unsent work, after a repair, after Sync all, with daily verification otherwise', () => {
  const now = Date.parse('2026-10-21T22:00:00Z');
  const ready = { syncCursor: '123', fullSyncAt: new Date(now - 60000).toISOString(), pending: [] };
  assert.equal(needsFullSync(ready, now), false);
  assert.equal(needsFullSync({ ...ready, syncCursor: undefined }, now), true);
  assert.equal(needsFullSync({ ...ready, pending: [{ id: 'e' }] }, now), true);
  assert.equal(needsFullSync({ ...ready, syncConflicts: { e: 'held' } }, now), true);
  assert.equal(needsFullSync({ ...ready, storageRecovered: 'x' }, now), true);
  assert.equal(needsFullSync({ ...ready, fullSyncAt: undefined }, now), true, 'Sync all');
  assert.equal(
    needsFullSync({ ...ready, fullSyncAt: new Date(now - 23 * 3600000).toISOString() }, now),
    false,
  );
  const due = { ...ready, fullSyncAt: new Date(now - FULL_SYNC_EVERY - 1).toISOString() };
  assert.equal(needsFullSync(due, now), false);
  assert.equal(verificationDue(due, now), true);
  assert.equal(verificationDue({ ...due, lastVerifiedAt: new Date(now).toISOString() }, now), false);
  assert.equal(verificationDue({ ...due, pending: [{ id: 'p' }] }, now), false);
});

test('retries correct an old record once, retain unrelated history and append new IDs in order', () => {
  const jobs = Array.from({ length: 10000 }, (_, id) => ({ id, amount: 1 }));
  const change = { jobs: [{ id: 0, amount: 4 }, { id: 10000 }, { id: 0, amount: 5 }, { id: 10001 }] };
  const first = mergeChanges({ jobs }, change);
  assert.deepEqual(mergeChanges(first, change), first);
  assert.equal(first.jobs.length, 10002);
  assert.equal(first.jobs[0].amount, 5);
  assert.equal(first.jobs[9999], jobs[9999]);
  assert.equal(first.jobs.at(-1).id, 10001);
  assert.equal(jobs[0].amount, 1);
});

test('complete stock snapshots replace stale entries while missing and incremental lists survive', () => {
  const old = [{ id: 'old' }];
  const ledger = {
    stockValues: old,
    lateCosts: old,
    stockRequests: old,
    locationStock: old,
    stockCounts: old,
  };
  const changes = { stockValues: [], lateCosts: [], stockRequests: [{ id: 'new' }], stockCounts: [] };
  assert.deepEqual(mergeChanges(ledger, changes), { ...changes, locationStock: old, stockCounts: old });
});

test('validate checkpoints without rounding or accepting a partial reset', () => {
  const ledger = { services: [], materials: [], customers: [], jobs: [], payments: [], checkouts: [] };
  const reply = { full: false, cursor: '9007199254740992', ledger };
  validateDownload(reply, false, reply.cursor);
  assert.throws(() => validateDownload(reply, false, '9007199254740993'));
  assert.throws(() => validateDownload(reply, true));
  assert.throws(() => validateDownload({ ...reply, full: true, ledger: {} }, true));
  for (const cursor of [null, 5, '', '18446744073709551616', '123abc'])
    assert.throws(() => validateDownload({ ...reply, full: true, cursor }, true));
});

test('never overwrite a newer checkpoint or cancel a requested repair during a download', () => {
  const state = { syncCursor: '15', cacheBranch: 'main', fullSyncAt: 'today' };
  assert.equal(sameCheckpoint(state, { ...state, pending: [{ id: 'local' }] }), true);
  for (const change of [
    { syncCursor: '16' },
    { cacheBranch: 'other' },
    { fullSyncAt: undefined },
    { storageRecovered: 'now' },
    { lastSynced: 'now' },
  ])
    assert.equal(sameCheckpoint(state, { ...state, ...change }), false);
});
