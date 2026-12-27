import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chosenItemsLedger,
  serviceChangesBlock,
  serviceEditBlock,
  setLocalBranch,
  soldAt,
  tagNewRecords,
} from '../src/branches.mjs';

const settings = {
  branches: [
    { id: 'main', name: 'Main branch' },
    { id: 'b-zoo0001', name: 'Zoo Road' },
    { id: 'b-kid0001', name: 'Kid shop', inheritFrom: 'b-zoo0001', sells: 'inherit' },
  ],
};
const shared = { id: 's1', description: 'Design' };
const zoo = { id: 's2', description: 'Zoo banner', ownerBranch: 'b-zoo0001' };

test('a branch’s own item is sold there and where its catalogue comes from (branch services)', () => {
  assert.equal(soldAt(settings, zoo, 'b-zoo0001'), true);
  assert.equal(soldAt(settings, zoo, 'b-kid0001'), true);
  assert.equal(soldAt(settings, zoo, 'main'), false);
  assert.equal(soldAt(settings, shared, 'b-zoo0001'), true);
  const atMain = chosenItemsLedger({ services: [shared, zoo], materials: [] }, settings, 'main');
  assert.deepEqual(
    atMain.services.map((s) => !!s.notSoldHere),
    [false, true],
  );
});

test('who can change an item: shared from main or by the General Manager, a branch’s at that branch', () => {
  assert.equal(serviceEditBlock(settings, shared, 'main', 2), '');
  assert.match(serviceEditBlock(settings, shared, 'b-zoo0001', 2), /^Design belongs to the business\./);
  assert.equal(serviceEditBlock(settings, shared, 'b-zoo0001', 4), '');
  assert.equal(serviceEditBlock(settings, zoo, 'b-zoo0001', 2), '');
  assert.match(serviceEditBlock(settings, zoo, 'main', 3), /^Zoo banner belongs to Zoo Road\./);
  assert.equal(serviceEditBlock({ branches: [] }, zoo, 'main', 1), '', 'no branches: no limits');
});

test('an item made at a branch belongs to it, unless the General Manager made it', () => {
  setLocalBranch('b-zoo0001', false, true);
  const after = { services: [shared, { id: 's3', description: 'New' }] };
  const made = tagNewRecords({ services: [shared] }, after, 'b-zoo0001');
  assert.equal(made.services[1].ownerBranch, 'b-zoo0001');
  assert.equal(made.services[0].ownerBranch, undefined);
  setLocalBranch('b-zoo0001', false, false);
  const byGm = tagNewRecords({ services: [] }, { services: [{ id: 's4', description: 'GM' }] }, 'b-zoo0001');
  assert.equal(byGm.services[0].ownerBranch, undefined);
  setLocalBranch('main');
});

test('reports can show shared items or one branch’s own items only', async () => {
  const { byItemOwner, itemOwnerNote, SHARED_ITEMS } = await import('../src/branches.mjs');
  const ledger = {
    services: [shared, zoo],
    jobs: [
      { id: 'j1', serviceId: 's1', itemOwner: 'main' },
      { id: 'j2', serviceId: 's2', itemOwner: 'b-zoo0001' },
    ],
  };
  assert.deepEqual(
    byItemOwner(ledger, SHARED_ITEMS).jobs.map((j) => j.id),
    ['j1'],
  );
  assert.deepEqual(
    byItemOwner(ledger, 'b-zoo0001').jobs.map((j) => j.id),
    ['j2'],
  );
  assert.equal(byItemOwner(ledger, ''), ledger);
  assert.match(itemOwnerNote('b-zoo0001', { 'b-zoo0001': 'Zoo Road' }), /Zoo Road's own/);
});

test('no kind of change to an item another branch or the business owns can be saved', () => {
  const items = [shared, zoo];
  const at = (here, rank, ...events) =>
    serviceChangesBlock(
      settings,
      items,
      events.map(([kind, id]) => ({ kind, data: { id } })),
      here,
      rank,
    );
  for (const kind of ['service.updated', 'service.archived', 'service.restored', 'service.display_set']) {
    for (const rank of [1, 2, 3]) {
      assert.match(at('b-zoo0001', rank, [kind, 's1']), /belongs to the business/, `${kind} rank ${rank}`);
      assert.match(at('main', rank, [kind, 's2']), /belongs to Zoo Road/);
      assert.equal(at('main', rank, [kind, 's1']), '');
      assert.equal(at('b-zoo0001', rank, [kind, 's2']), '');
    }
    for (const rank of [4, 5]) assert.equal(at('b-zoo0001', rank, [kind, 's1']), '');
  }
  // One refused change stops the whole set, so half an edit is never queued.
  assert.match(at('b-zoo0001', 2, ['service.updated', 's2'], ['service.updated', 's1']), /the business/);
  // New items, stock and everything else are not limited by who owns items.
  assert.equal(at('b-zoo0001', 2, ['service.created', 's9'], ['material.stock_added', 's1']), '');
});
