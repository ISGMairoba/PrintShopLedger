// Audit H1 (27 Dec 2026): reports use who owned an item when it was sold. Changing its owner later
// never moves past sales to another branch.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOT_RECORDED,
  SHARED_ITEMS,
  byItemOwner,
  itemOwnerAtSale,
  itemOwnerNote,
  itemOwnerPicks,
  setLocalBranch,
  tagNewRecords,
} from '../src/branches.mjs';

const card = { id: 's1', description: 'Card', ownerBranch: 'b-zoo0001' };
const jobs = [
  // Sold before items could belong to a branch: always the business's.
  { id: 'old', serviceId: 's1', createdAt: '2026-11-02T09:00:00Z' },
  // Sold while shared, then while Zoo Road's.
  { id: 'shared', serviceId: 's1', createdAt: '2026-12-27T09:00:00Z', itemOwner: 'main' },
  { id: 'zoo', serviceId: 's1', createdAt: '2026-12-28T09:00:00Z', itemOwner: 'b-zoo0001' },
  // Sold after items could change owner and before the owner was kept, with no proof either way.
  { id: 'lost', serviceId: 's1', createdAt: '2026-12-26T09:00:00Z' },
  // Not from an item at all.
  { id: 'custom', createdAt: '2026-12-26T09:00:00Z' },
];
const ids = (ledger, pick) => byItemOwner(ledger, pick).jobs.map((j) => j.id);

test('a transfer does not move past sales', () => {
  for (const ownerBranch of [null, 'b-zoo0001', 'b-gari001']) {
    const ledger = { services: [{ ...card, ownerBranch }], jobs };
    assert.deepEqual(ids(ledger, SHARED_ITEMS), ['old', 'shared', 'custom']);
    assert.deepEqual(ids(ledger, 'b-zoo0001'), ['zoo']);
    assert.deepEqual(ids(ledger, 'b-gari001'), []);
    assert.deepEqual(ids(ledger, NOT_RECORDED), ['lost'], 'never guessed');
  }
});

test('every sale is in exactly one group', () => {
  const ledger = { services: [card], jobs };
  const groups = itemOwnerPicks(ledger);
  assert.deepEqual(groups, [SHARED_ITEMS, 'b-zoo0001', NOT_RECORDED]);
  assert.equal(groups.flatMap((g) => ids(ledger, g)).length, jobs.length);
  assert.match(itemOwnerNote('b-zoo0001', { 'b-zoo0001': 'Zoo Road' }), /Zoo Road.*when they were sold/);
  assert.match(itemOwnerNote(NOT_RECORDED), /not recorded/);
  // Nothing to choose while every sale is of a shared item.
  assert.deepEqual(itemOwnerPicks({ services: [{ id: 's' }], jobs: [jobs[0]] }), []);
});

test('a sale made offline is marked with the owner at that moment', () => {
  const sell = (services, job, here = 'main') =>
    tagNewRecords({ services, jobs: [] }, { services, jobs: [job] }, here).jobs[0];
  try {
    setLocalBranch('main', false, true, true);
    assert.equal(itemOwnerAtSale(sell([card], { id: 'j', serviceId: 's1' })), 'b-zoo0001');
    assert.equal(sell([{ id: 's2' }], { id: 'j', serviceId: 's2' }).itemOwner, 'main');
    // A correction to another item follows the new item; any other change keeps it.
    const before = {
      services: [card, { id: 's2' }],
      jobs: [{ id: 'j', serviceId: 's1', itemOwner: 'main' }],
    };
    const change = (serviceId) =>
      tagNewRecords(before, { ...before, jobs: [{ ...before.jobs[0], serviceId, version: 2 }] }).jobs[0];
    assert.equal(change('s2').itemOwner, 'main');
    assert.equal(change('s1').itemOwner, 'main');
    // A business without branches is left as it is.
    setLocalBranch('main');
    assert.equal(sell([card], { id: 'j', serviceId: 's1' }).itemOwner, undefined);
  } finally {
    setLocalBranch('main');
  }
});
