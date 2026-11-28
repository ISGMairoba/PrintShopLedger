import { test } from 'node:test';
import assert from 'node:assert/strict';

test('Hide amounts: the screen shows ₦ ••••, documents and messages keep the amounts', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  const m = await import('../src/amounts.mjs');
  assert.equal(m.currency(150000), '₦1,500.00');
  m.setAmountsHidden(true);
  assert.equal(m.currency(150000), '₦ ••••');
  assert.equal(m.documentCurrency(150000), '₦1,500.00');
  assert.equal(store.get('printshopledger:hide-amounts'), '1');
  m.setAmountsHidden(false);
  assert.equal(m.currency(150000), '₦1,500.00');
  m.setHiddenAtStart(true);
  assert.equal(m.hiddenAtStart(), true);
});
