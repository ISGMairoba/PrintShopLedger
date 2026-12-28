// The four money permissions (owner's decision, 27 Dec 2026). supabase/tests/money_rights_matrix.sql
// asks the server the same questions (scripts/make-money-rights-matrix.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { moneyChangesBlock, moneyRights, rightsOf } from '../src/money-rights.mjs';
import { pricingDefaults, validatePricingSettings } from '../src/pricing-templates.mjs';
import { withBranchSettings } from '../src/branches.mjs';

const has = (pricing, rank) =>
  Object.entries(rightsOf(pricing, rank))
    .filter(([, v]) => v)
    .map(([k]) => k)
    .join(' ');
const all = 'seeCosts editCosts editPrices seeProfit';

test('a new business: Managers see and change costs; Admins change prices only', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((r) => has(pricingDefaults(), r)),
    ['', 'editPrices', all, all, all],
  );
});

test('a business that chose who sees costs keeps exactly what each rank could do', () => {
  assert.deepEqual(
    [1, 2, 3].map((r) => has({ auditRanks: [2, 3] }, r)),
    ['', all, all],
  );
  assert.deepEqual(
    [1, 2, 3].map((r) => has({ auditRanks: [] }, r)),
    ['', 'editPrices', 'editPrices'],
  );
  // A cashier allowed to see costs still can't change anything.
  assert.equal(has({ auditRanks: [1] }, 1), 'seeCosts seeProfit');
});

test('each permission is separate, and changing a cost needs seeing it', () => {
  const p = { auditRanks: [3], costEditRanks: [2, 3], priceEditRanks: [3], profitRanks: [1, 2] };
  assert.deepEqual(
    [1, 2, 3].map((r) => has(p, r)),
    ['seeProfit', 'seeProfit', 'seeCosts editCosts editPrices'],
  );
});

test('working at every branch gives nothing, and one strict branch is enough to refuse', () => {
  const settings = {
    pricing: { auditRanks: [3] },
    branches: [{ id: 'main' }, { id: 'b-zoo0001' }, { id: 'b-gari001' }],
    branchSettings: { 'b-zoo0001': { pricing: { pricing: { auditRanks: [2, 3] } } } },
  };
  const at = (branch, everyBranch) => moneyRights(settings, { rank: 2, branch, everyBranch }).seeCosts;
  assert.equal(at('b-zoo0001', false), true, 'The branch gives it to its Admins');
  assert.equal(at('b-zoo0001', true), false, 'Their copy would hold the other branches’ costs too');
  assert.equal(at('main', true), false);
  assert.equal(moneyRights(settings, { rank: 1, branch: 'main', everyBranch: true }).editPrices, false);
});

test('settings keep the permissions and refuse wrong ones; branches override one at a time', () => {
  const set = { enabled: true, templates: [], auditRanks: [3], profitRanks: [2, 3], priceEditRanks: [3] };
  assert.deepEqual(validatePricingSettings(set).profitRanks, [2, 3]);
  assert.equal('costEditRanks' in validatePricingSettings(set), false);
  assert.throws(() => validatePricingSettings({ ...set, costEditRanks: [1] }), /Change costs/);
  const settings = {
    pricing: set,
    branches: [{ id: 'main' }, { id: 'b-zoo0001' }],
    branchSettings: { 'b-zoo0001': { pricing: { pricing: { profitRanks: [3] } } } },
  };
  assert.deepEqual(rightsOf(withBranchSettings(settings, 'b-zoo0001').pricing, 2), {
    seeCosts: false,
    editCosts: false,
    editPrices: false,
    seeProfit: false,
  });
});

test('changes someone may not make are refused before they are queued', () => {
  const item = {
    id: 's',
    price: 500,
    packPrices: [{ quantity: 10, price: 4000 }],
    priceTiers: [],
    costing: { key: 'card', amount: 100, per: 1 },
    listPrices: {},
  };
  const ledger = { services: [item], materials: [{ id: 'm', costPrice: 20 }] };
  const block = (rights, kind, data) => moneyChangesBlock({ ...rights }, ledger, [{ kind, data }]);
  const none = { seeCosts: false, editCosts: false, editPrices: false, seeProfit: false };
  const same = { id: 's', price: 500, packPrices: [{ price: 4000, quantity: 10 }], priceTiers: [] };
  assert.equal(block(none, 'service.updated', { ...same, costing: item.costing }), '');
  assert.equal(block(none, 'service.updated', { ...same, costing: { key: 'card' } }), '', 'A hidden cost');
  assert.match(block(none, 'service.updated', { ...same, price: 501 }), /selling prices/);
  assert.match(block(none, 'service.updated', { ...same, packPrices: [] }), /selling prices/);
  assert.match(block(none, 'service.created', { id: 'n', price: 5 }), /selling prices/);
  assert.match(block(none, 'service.display_set', { id: 's', listPrices: { w: { price: 1 } } }), /selling/);
  const prices = { ...none, editPrices: true };
  assert.equal(block(prices, 'service.updated', { ...same, price: 501 }), '');
  assert.match(block(prices, 'service.updated', { ...same, costing: { amount: 90, per: 1 } }), /costs/);
  assert.match(block(prices, 'material.updated', { id: 'm', costPrice: 21 }), /costs/);
  assert.equal(block(prices, 'material.updated', { id: 'm', costPrice: null }), '');
  // At a branch with its own prices the device shows the branch's; the business's is what is sent.
  const branch = { services: [{ ...item, price: 700, packPrices: [], base: item }], materials: [] };
  assert.equal(moneyChangesBlock(none, branch, [{ kind: 'service.updated', data: same }]), '');
});
