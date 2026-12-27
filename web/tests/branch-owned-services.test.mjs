import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chosenItemsLedger,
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
