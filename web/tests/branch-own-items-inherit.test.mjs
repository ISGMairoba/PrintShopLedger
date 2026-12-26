// Audit 26 Dec 2026, B1: a branch always sells its own items, plus what it inherits, even when its
// catalogue comes from a branch that sells only chosen items.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chosenItemsLedger, soldAt } from '../src/branches.mjs';

const settings = {
  branches: [
    { id: 'main', name: 'Main branch' },
    { id: 'b-zoo0001', name: 'Zoo Road', sells: 'chosen' },
    { id: 'b-kid0001', name: 'Kid shop', inheritFrom: 'b-zoo0001', sells: 'inherit' },
  ],
};
const kidOwn = { id: 'k1', description: 'Kid sticker', ownerBranch: 'b-kid0001', soldAt: [] };
const zooOwn = { id: 'z1', description: 'Zoo banner', ownerBranch: 'b-zoo0001', soldAt: [] };
const chosenAtZoo = { id: 's1', description: 'Design', soldAt: ['b-zoo0001'] };
const notChosen = { id: 's2', description: 'Binding', soldAt: [] };

test("a branch sells its own new item even when its catalogue comes from a 'chosen items' branch", () => {
  assert.equal(soldAt(settings, kidOwn, 'b-kid0001'), true);
  assert.equal(soldAt(settings, zooOwn, 'b-zoo0001'), true);
  // and what it inherits: the source's own items and the source's chosen items
  assert.equal(soldAt(settings, zooOwn, 'b-kid0001'), true);
  assert.equal(soldAt(settings, chosenAtZoo, 'b-kid0001'), true);
  // but not items the source does not sell, nor another branch's own items
  assert.equal(soldAt(settings, notChosen, 'b-kid0001'), false);
  assert.equal(soldAt(settings, kidOwn, 'b-zoo0001'), false);
  assert.equal(soldAt(settings, kidOwn, 'main'), false);
});

test('the Kid shop catalogue shows its own item', () => {
  const kid = chosenItemsLedger({ services: [kidOwn, notChosen], materials: [] }, settings, 'b-kid0001');
  assert.deepEqual(
    kid.services.map((s) => !!s.notSoldHere),
    [false, true],
  );
});
