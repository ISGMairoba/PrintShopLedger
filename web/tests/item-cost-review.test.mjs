// Codex's review of PR #349 (26 Dec 2026): material-only items in templates, permanent borrowing
// protection, exact conversions, and unknown costs making profit incomplete.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, id, bookTemplate } from './pricing-fixture.mjs';
import {
  costIncomplete,
  priceTemplate,
  snapshotUnknownCosts,
  validateTemplate,
} from '../src/pricing-templates.mjs';
import { convertCost, itemCostParts, materialKobo } from '../src/item-cost.mjs';
import { applyMaterialEvent } from '../src/materials.mjs';
import { jobCost, profitReport } from '../src/profit.mjs';
import { actualJobCost } from '../src/actual-cost.mjs';
import { extraMaterialsCost } from '../src/production-materials.mjs';

const INPUTS = { sheets_per_book: 25, inner_paper: 2, cover_card: 1 };
const paperItem = (ledger) => ledger.services.find((x) => x.id === id(6));
const paperCost = (priced) => priced.expenses.find((e) => e.key === 'paper_expense').amount;
const withNone = () => {
  const t = bookTemplate();
  const paper = t.variables.find((v) => v.key === 'inner_paper');
  paper.options = [...paper.options, { value: 3, label: 'No paper' }];
  paper.max = 3;
  return validateTemplate(t);
};
/** The paper item as Material cost only, on a material costing `kobo` (null: unknown). */
const materialOnly = (kobo, costing = null) => {
  const { ledger } = fixture();
  const s = paperItem(ledger);
  s.costing = costing;
  const m = ledger.materials.find((x) => x.id === s.materialId);
  m.ownCostOnly = true;
  if (kobo === null) delete m.costPrice;
  else m.costPrice = kobo;
  return ledger;
};

test('1: a Material cost only item brings its material cost into a template', () => {
  const sheets = priceTemplate(materialOnly(1000), withNone(), INPUTS, 50);
  const used = Number(sheets.stock.find((x) => x.materialId === id(4)).quantity);
  assert.equal(Number(paperCost(sheets)), used * 10);
  assert.equal(costIncomplete(sheets, 50), false);
  // With a formula name but no amount, the same.
  assert.equal(
    paperCost(priceTemplate(materialOnly(1000, { key: 'paper_80' }), withNone(), INPUTS, 50)),
    paperCost(sheets),
  );
});

test('5: known zero, unknown and not chosen are told apart in a template', () => {
  const zero = priceTemplate(materialOnly(0), withNone(), INPUTS, 50);
  assert.equal(paperCost(zero), '0');
  assert.deepEqual(snapshotUnknownCosts(zero, 50), []);
  const unknown = priceTemplate(materialOnly(null), withNone(), INPUTS, 50);
  assert.equal(paperCost(unknown), '0', 'the price can still be worked out');
  assert.deepEqual(
    snapshotUnknownCosts(unknown, 50).map((u) => u.serviceId),
    [id(6)],
  );
  const none = priceTemplate(materialOnly(null), withNone(), { ...INPUTS, inner_paper: 3 }, 50);
  assert.deepEqual(snapshotUnknownCosts(none, 50), []);
});

test('5: an unknown cost in a part that is not used leaves the profit complete', () => {
  const { ledger } = fixture();
  // Film's material has no cost of its own and never borrows.
  ledger.materials.push({ ...ledger.materials[0], id: id(78), name: 'Film roll', ownCostOnly: true });
  const film = {
    ...paperItem(ledger),
    id: id(77),
    description: 'Film',
    materialId: id(78),
    costing: { key: 'film' },
  };
  ledger.services.push(film);
  const t = bookTemplate();
  t.variables.push({
    key: 'laminate',
    label: 'Laminate',
    kind: 'yesno',
    unit: '',
    default: 0,
    min: 0,
    max: 1,
    integer: true,
  });
  t.expenses.push({ key: 'film_cost', label: 'Film', formula: 'IF(laminate, quantity * film, 0)' });
  const template = validateTemplate(t);
  const off = priceTemplate(ledger, template, { ...INPUTS, laminate: 0 }, 50);
  const on = priceTemplate(ledger, template, { ...INPUTS, laminate: 1 }, 50);
  assert.deepEqual(snapshotUnknownCosts(off, 50), []);
  assert.deepEqual(
    snapshotUnknownCosts(on, 50).map((u) => u.name),
    ['Film'],
  );
  assert.equal(on.price.cost, off.price.cost);
});

test('5: profit is incomplete for a template job with an unknown cost, estimated and actual', () => {
  const ledger = materialOnly(null);
  const make = (inputs) => ({
    id: 'j',
    serviceId: 't',
    quantity: 50,
    amount: 1000000,
    productionStatus: 'Added',
    createdAt: '2026-12-26T09:00:00Z',
    templateSnapshot: priceTemplate(ledger, withNone(), inputs, 50),
  });
  const incomplete = make(INPUTS);
  const l = { ...ledger, jobs: [incomplete], expenses: [], materialHistory: [] };
  assert.equal(jobCost(l, incomplete).known, false);
  assert.equal(actualJobCost(l, incomplete).known, false);
  assert.equal(profitReport(l, '2026-12-26', '2026-12-26').totals.unknownJobs, 1);
  const none = make({ ...INPUTS, inner_paper: 3 });
  assert.equal(jobCost({ ...l, jobs: [none] }, none).known, true);
});

const paper = {
  id: 'paper',
  name: 'A4 paper',
  measurementUnit: 'sheet',
  available: 1,
  version: 1,
  requireSize: false,
};
const item = (costing, extra = {}) => ({
  id: 'i',
  description: 'Printing',
  materialId: 'paper',
  archived: false,
  costing,
  ...extra,
});

test('2: clearing a cost price never brings borrowing back, whatever the material was', () => {
  const lender = item({ key: 'x', amount: 2500, per: 1 });
  // An existing material that already had its own price before this change (no ownCostOnly flag).
  const l = {
    materials: [{ ...paper, costPrice: 1000 }],
    materialHistory: [],
    services: [lender],
    jobs: [],
    expenses: [],
  };
  const cleared = applyMaterialEvent(l, {
    id: 'e1',
    kind: 'material.updated',
    data: {
      id: 'paper',
      name: 'A4 paper',
      available: 1,
      measurementUnit: 'sheet',
      requireSize: false,
      costPrice: null,
      baseVersion: 1,
      modifiedBy: 'u',
      modifiedByLabel: 'O',
      modifiedAt: '2026-12-26T09:00:00Z',
    },
  });
  assert.equal(materialKobo(cleared, 'paper'), null);
});

test('3: conversions keep fractional unit costs exactly', () => {
  // ₦5,000 for 1,500 sheets of paper (₦3.3333… a sheet), an item costing ₦20 a sheet in all.
  const lender = item({ key: 'ream', amount: 500000, per: 1500 }, { id: 'ream' });
  const l = { materials: [{ ...paper }], services: [lender] };
  const own = convertCost(l, item({ key: 'p', amount: 2000, per: 1 }), 'own');
  assert.equal(own.changesTotal, false);
  assert.equal((own.costing.amount * 1500 + 500000 * own.costing.per) / (1500 * own.costing.per), 2000);
  const back = convertCost(l, item(own.costing), 'total');
  assert.equal(back.changesTotal, false);
  assert.equal(back.costing.amount / back.costing.per, 2000);
});

test('3: a total that really moves is said to move, and by how much', () => {
  // A cost price no small quantity makes whole: the nearest amount moves the total by a fraction.
  const l = { materials: [{ ...paper, costPrice: 0.1234567891 }], services: [] };
  const own = convertCost(l, item({ key: 'p', amount: 2000, per: 1 }), 'own');
  const after = itemCostParts(l, item(own.costing)).total;
  assert.notEqual(after, 2000);
  assert.equal(own.changesTotal, true);
  assert.ok(Math.abs(own.difference - (after - 2000)) < 1e-9);
});

test('4: Material cost only to Fixed total starts from the material cost', () => {
  const l = { materials: [{ ...paper, costPrice: 1000 }], services: [] };
  const r = convertCost(l, item(null), 'total');
  assert.equal(r.costing.amount / r.costing.per, 1000);
  assert.equal(r.changesTotal, false);
  const bulk = {
    materials: [{ ...paper }],
    services: [item({ key: 'ream', amount: 500000, per: 1500 }, { id: 'ream' })],
  };
  const b = convertCost(bulk, item(null), 'total');
  assert.equal(b.costing.amount * 1500, 500000 * b.costing.per);
});

test('4: dropping an additional cost is never silent, even when the material cost is unknown', () => {
  const l = { materials: [{ ...paper, ownCostOnly: true }], services: [] };
  const own = item({ key: 'p', amount: 1500, per: 1, basis: 'own' });
  assert.equal(convertCost(l, own, 'material').changesTotal, true);
  assert.ok(convertCost(l, own, 'total').error, 'the whole cost is not known, so it is not made up');
  // Adding to an unknown material is allowed: the total stays unknown.
  assert.equal(convertCost(l, item(null), 'own').error, undefined);
});

test('materials added in production use the material’s own cost price', () => {
  const l = {
    materials: [{ ...paper, costPrice: 1200 }],
    services: [item({ key: 'p', amount: 1500, per: 1, basis: 'own' })],
  };
  assert.deepEqual(extraMaterialsCost(l, [{ materialId: 'paper', quantity: 2 }]), {
    kobo: 2400,
    unpriced: [],
  });
});

test('unknown costs under a minimum or rounding still make profit incomplete', () => {
  const snapshot = (formula) => ({
    template: { variables: [], computed: [], expenses: [{ key: 'work', formula }] },
    references: [{ serviceId: 'film', name: 'Film', key: 'film', rate: '0', unknown: true }],
  });
  assert.equal(costIncomplete(snapshot('MAX(5000, film)'), 1), true);
  assert.equal(costIncomplete(snapshot('ROUND(film / 10000, 0)'), 1), true);
  assert.equal(costIncomplete(snapshot('IF(film > 5000, 1, 0)'), 1), true);
  assert.equal(costIncomplete(snapshot('quantity * film'), 0), false);
  assert.equal(costIncomplete(snapshot('IF(0, film, 10)'), 1), false);
});
