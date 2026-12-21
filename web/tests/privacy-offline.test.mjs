import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cachedAccess, workspaceKey } from '../src/app/offline-workspace.mjs';
import { customerInfo, customersHidden, setCustomersHidden } from '../src/customer-privacy.mjs';
import { amountsHidden, setAmountsHidden } from '../src/amounts.mjs';

test('only the saved business and active staff member can resume a workspace', (t) => {
  const business = { user: { id: 'shop-owner' } };
  const staff = { user: { id: 'cashier' } };
  const storage = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key) => storage.get(key) },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  const id = 'shop-owner:cashier';
  const key = workspaceKey(id);
  const item = { id: 'main', userId: 'cashier', accessLevel: 1 };
  for (const invalid of [
    undefined,
    'bad',
    '[]',
    'null',
    JSON.stringify([{ ...item, accessLevel: 0 }]),
    JSON.stringify([{ ...item, userId: 'another' }]),
    JSON.stringify([item, { ...item, userId: 'another' }]),
  ]) {
    storage.set(key, invalid);
    assert.equal(cachedAccess(business, staff), '');
  }
  storage.set(key, JSON.stringify([item]));
  assert.equal(cachedAccess(business, staff), id);
  assert.equal(cachedAccess(null, staff), '');
  assert.equal(cachedAccess(business, null), '');
  assert.equal(cachedAccess({ user: { id: 'other' } }, staff), '');
  assert.equal(cachedAccess(business, { user: { id: 'other' } }), '');
});

test('customer and money privacy switch independently without changing stored values', (t) => {
  const customer = { name: 'Sample', address: 'Street', phone: '0123' };
  const before = { ...customer };
  const initial = customersHidden();
  const money = amountsHidden();
  t.after(() => {
    setCustomersHidden(initial);
    setAmountsHidden(money);
  });
  setAmountsHidden(false);
  setCustomersHidden(true);
  assert.equal(amountsHidden(), false);
  for (const value of Object.values(customer)) assert.equal(customerInfo(value), '••••');
  assert.equal(customerInfo(''), '');
  setAmountsHidden(true);
  setCustomersHidden(false);
  assert.equal(amountsHidden(), true);
  assert.deepEqual(customer, before);
  assert.equal(customerInfo(customer.name), 'Sample');
});
