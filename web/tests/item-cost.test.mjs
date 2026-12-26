import test from 'node:test';
import assert from 'node:assert/strict';
import { itemCostParts, materialKobo, materialRate } from '../src/item-cost.mjs';
import { jobCost } from '../src/profit.mjs';
import { canonical } from '../src/pricing-formulas.mjs';

const ledger = () => ({
  materials: [{ id: 'paper', name: 'A4 paper', measurementUnit: 'sheet' }],
  services: [
    {
      id: 'print',
      description: 'Printing',
      materialId: 'paper',
      archived: false,
      createdAt: '2026-01-01',
      costing: { key: 'printing', amount: 1500, per: 1, basis: 'own' },
    },
    {
      id: 'ream',
      description: 'Paper ream',
      materialId: 'paper',
      archived: false,
      createdAt: '2026-02-01',
      costing: { key: 'ream', amount: 500000, per: 500 },
    },
  ],
  jobs: [],
  expenses: [],
});

test('paper ₦10 + printing ₦15 = ₦25, and it follows the paper price', () => {
  const l = ledger();
  assert.deepEqual(itemCostParts(l, l.services[0]), { material: 1000, own: 1500, total: 2500, basis: 'own' });
  assert.equal(canonical(materialRate(l, 'paper')), '10');
  l.materials[0].costPrice = 1200;
  assert.equal(itemCostParts(l, l.services[0]).total, 2700);
});

test('a material never takes its cost from an own-part cost', () => {
  const l = ledger();
  l.services = [l.services[0]];
  assert.equal(materialKobo(l, 'paper'), null);
  // The paper's cost is unknown, so the item's total is unknown too, not just its own part (audit C2).
  assert.deepEqual(itemCostParts(l, l.services[0]), { material: null, own: 1500, total: null, basis: 'own' });
});

test('a whole cost stays the whole cost', () => {
  const l = ledger();
  // The paper borrows its cost from this item, so the item sees no material cost of its own (audit C1).
  assert.deepEqual(itemCostParts(l, l.services[1]), {
    material: null,
    own: null,
    total: 1000,
    basis: 'total',
  });
});

test('profit: an own-part job costs its material plus its own part', () => {
  const l = ledger();
  const job = { id: 'j', serviceId: 'print', materialId: 'paper', materialNeeded: 4, quantity: 4 };
  assert.equal(jobCost(l, job).kobo, 4 * 2500);
  // As stamped at the sale: own part ₦15, paper ₦10.
  const stamped = { ...job, costRates: { service: 1500, serviceBasis: 'own', materials: { paper: 1000 } } };
  l.materials[0].costPrice = 9999;
  assert.equal(jobCost(l, stamped).kobo, 4 * 2500);
  // An older stamp with a whole cost.
  const whole = { ...job, costRates: { service: 2000, materials: { paper: 1000 } } };
  assert.equal(jobCost(l, whole).kobo, 4 * 2000);
});
