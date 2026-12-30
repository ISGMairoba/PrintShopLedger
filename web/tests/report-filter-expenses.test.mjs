// Audit 26 Dec 2026, R1: a filtered report must not charge a shared expense in full to the orders
// that are left. The expense is split across every order it is linked to first, then filtered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { jobCost } from '../src/profit.mjs';
import { byItemOwner, SHARED_ITEMS } from '../src/branches.mjs';
import { onPriceList, RETAIL_ONLY } from '../src/price-lists.mjs';

const ledger = () => ({
  materials: [],
  services: [
    { id: 'shared', description: 'Shared item', materialId: null, ownerBranch: null },
    { id: 'zoo', description: 'Zoo item', materialId: null, ownerBranch: 'b-zoo0001' },
  ],
  jobs: [
    {
      id: 'j1',
      serviceId: 'shared',
      itemOwner: 'main',
      amount: 1000000,
      quantity: 1,
      productionStatus: 'Added',
    },
    {
      id: 'j2',
      serviceId: 'zoo',
      itemOwner: 'b-zoo0001',
      amount: 1000000,
      quantity: 1,
      productionStatus: 'Added',
      priceList: 'wholesale',
    },
  ],
  // ₦2,000 transport for both orders.
  expenses: [{ id: 'e1', amount: 200000, jobIds: ['j1', 'j2'] }],
});

const linked = (l, id) =>
  jobCost(
    l,
    l.jobs.find((j) => j.id === id),
  ).kobo;

test('the whole report: each order carries half of the shared expense', () => {
  const l = ledger();
  assert.equal(linked(l, 'j1') + linked(l, 'j2'), 200000);
});

test('filtered by whose items: each order still carries only its half', () => {
  const all = ledger();
  assert.equal(linked(byItemOwner(all, SHARED_ITEMS), 'j1'), 100000);
  assert.equal(linked(byItemOwner(all, 'b-zoo0001'), 'j2'), 100000);
});

test('filtered by price list: each order still carries only its half', () => {
  const all = ledger();
  assert.equal(linked(onPriceList(all, RETAIL_ONLY), 'j1'), 100000);
  assert.equal(linked(onPriceList(all, 'wholesale'), 'j2'), 100000);
  // Both filters together.
  assert.equal(linked(byItemOwner(onPriceList(all, RETAIL_ONLY), SHARED_ITEMS), 'j1'), 100000);
});
