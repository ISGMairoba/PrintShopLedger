// Audit 26 Dec 2026, C1–C3 (plans/audit-26-dec-2026.md), with the owner's decisions of 02:59:
// three cost methods, no self-reference, borrowing only for existing materials, exact bulk costs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMaterialEvent } from '../src/materials.mjs';
import {
  convertCost,
  costFields,
  costMethod,
  costingFromFields,
  itemCostParts,
  materialCostSource,
  materialKobo,
} from '../src/item-cost.mjs';

const actor = { modifiedBy: 'u', modifiedByLabel: 'Owner', modifiedAt: '2026-12-26T09:00:00Z' };
const paper = {
  id: 'paper',
  name: 'A4 paper',
  measurementUnit: 'sheet',
  available: 100,
  version: 1,
  archived: false,
};
// An existing item with a whole cost of ₦25 a sheet; the paper has no cost price of its own.
const printing = {
  id: 'print',
  description: 'Black printing',
  materialId: 'paper',
  archived: false,
  createdAt: '2026-01-01',
  costing: { key: 'black', amount: 2500, per: 1 },
};
const ledger = () => ({ materials: [{ ...paper }], services: [{ ...printing }], jobs: [], expenses: [] });

test('C1: an item is never its own material’s cost', () => {
  const l = ledger();
  // Other items may still borrow the paper's cost from it (existing material)...
  assert.equal(materialKobo(l, 'paper'), 2500);
  // ...but the item itself sees its material as having no cost of its own.
  assert.equal(itemCostParts(l, l.services[0]).material, null);
  assert.deepEqual(materialCostSource(l, 'paper', 'print'), { kobo: null, source: null, item: null });
});

test('C1: converting a whole cost keeps the total, or is refused — never ₦0', () => {
  const l = ledger();
  // The paper's cost would come only from this item: refused, with what to do.
  const refused = convertCost(l, l.services[0], 'own');
  assert.equal(refused.costing, undefined);
  assert.match(refused.error, /Set A4 paper's cost price first/);
  // With a cost price on the paper (₦10), the total stays ₦25: ₦10 + ₦15.
  l.materials[0].costPrice = 1000;
  const kept = convertCost(l, l.services[0], 'own');
  assert.deepEqual(kept.costing, { key: 'black', amount: 1500, per: 1, basis: 'own' });
  assert.equal(kept.before, 2500);
  assert.equal(kept.after, 2500);
  // Material cost only changes the total, so it says so and needs confirming.
  const materialOnly = convertCost(l, l.services[0], 'material');
  assert.deepEqual(materialOnly.costing, { key: 'black' });
  assert.equal(materialOnly.after, 1000);
  assert.equal(materialOnly.changesTotal, true);
});

test('C2: methods are read from what is stored, never guessed', () => {
  assert.equal(costMethod({ materialId: 'paper', costing: null }), 'material');
  assert.equal(costMethod({ materialId: 'paper', costing: { key: 'x' } }), 'material');
  assert.equal(
    costMethod({ materialId: 'paper', costing: { key: 'x', amount: 1, per: 1, basis: 'own' } }),
    'own',
  );
  assert.equal(costMethod({ materialId: 'paper', costing: { key: 'x', amount: 1, per: 1 } }), 'total');
  assert.equal(costMethod({ materialId: null, costing: { key: 'x', amount: 1, per: 1 } }), 'total');
  assert.equal(costMethod({ materialId: null, costing: null }), 'total');
});

test('C2: a new material never borrows a cost; an existing one does until it has its own', () => {
  let l = ledger();
  l = applyMaterialEvent(l, {
    id: 'e1',
    kind: 'material.created',
    data: { id: 'card', name: 'Card', available: 0, measurementUnit: 'sheet', requireSize: false, ...actor },
  });
  l.services.push({
    ...printing,
    id: 'cert',
    materialId: 'card',
    costing: { key: 'cert', amount: 26000, per: 1 },
  });
  assert.equal(
    materialKobo(l, 'card'),
    null,
    'a new material must not borrow ₦260 from Certificate printing',
  );
  // The existing paper borrows, and says from where.
  assert.deepEqual(materialCostSource(l, 'paper'), {
    kobo: 2500,
    source: 'borrowed',
    item: 'Black printing',
  });
  // Once the paper has its own cost, it never borrows again, even after the cost is cleared.
  l = applyMaterialEvent(l, {
    id: 'e2',
    kind: 'material.updated',
    data: {
      id: 'paper',
      name: 'A4 paper',
      available: 100,
      measurementUnit: 'sheet',
      requireSize: false,
      costPrice: 1000,
      baseVersion: 1,
      ...actor,
    },
  });
  assert.deepEqual(materialCostSource(l, 'paper'), { kobo: 1000, source: 'own', item: null });
  l = applyMaterialEvent(l, {
    id: 'e3',
    kind: 'material.updated',
    data: {
      id: 'paper',
      name: 'A4 paper',
      available: 100,
      measurementUnit: 'sheet',
      requireSize: false,
      costPrice: null,
      baseVersion: 2,
      ...actor,
    },
  });
  assert.equal(materialKobo(l, 'paper'), null);
});

test('C2: an unknown material cost stays unknown, not ₦0', () => {
  const l = ledger();
  l.materials[0].ownCostOnly = true;
  const materialOnly = { ...printing, id: 'plain', costing: null };
  l.services.push(materialOnly);
  assert.deepEqual(itemCostParts(l, materialOnly), {
    material: null,
    own: null,
    total: null,
    basis: 'material',
  });
});

test('C3: a bulk cost keeps its amount and quantity exactly', () => {
  const bulk = { key: 'ream', amount: 500000, per: 1500, basis: 'own' };
  const fields = costFields(bulk);
  assert.deepEqual(fields, { amount: '5000.00', per: '1500' });
  assert.deepEqual(costingFromFields(fields, { key: 'ream', basis: 'own' }), bulk);
  // 150,000 units cost exactly ₦500,000.
  assert.equal(Math.round((bulk.amount / bulk.per) * 150000), 50000000);
});
