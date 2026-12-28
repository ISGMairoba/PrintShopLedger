// Re-check of #351 (audit B1) over every catalogue configuration, 27 Dec 2026. A branch sells its own
// items, and those of every branch its catalogue comes through, not only the last one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chosenItemsLedger, soldAt } from '../src/branches.mjs';

// Main (everything) ← Titi (inherit) ← Kiosk (inherit); Zoo (chosen) ← Kid (inherit) ← Stand (inherit);
// Gari takes only its settings from Zoo and chooses its own items.
const settings = {
  branches: [
    { id: 'main', name: 'Main branch' },
    { id: 'b-titi001', name: 'Titi', sells: 'inherit', inheritFrom: 'main' },
    { id: 'b-kiosk01', name: 'Kiosk', sells: 'inherit', inheritFrom: 'b-titi001' },
    { id: 'b-zoo0001', name: 'Zoo Road', sells: 'chosen' },
    { id: 'b-kid0001', name: 'Kid shop', sells: 'inherit', inheritFrom: 'b-zoo0001' },
    { id: 'b-stand01', name: 'Stand', sells: 'inherit', inheritFrom: 'b-kid0001' },
    { id: 'b-gari001', name: 'Gari', sells: 'chosen', inheritFrom: 'b-zoo0001' },
  ],
};
const ids = settings.branches.map((b) => b.id);
const at = (item) => ids.filter((id) => soldAt(settings, item, id));

test('each kind of item is sold exactly where its catalogue puts it', () => {
  const own = (ownerBranch) => ({ id: ownerBranch, ownerBranch, soldAt: [] });
  // Shared: everywhere that sells everything; chosen branches (and those below) only when picked.
  assert.deepEqual(at({ id: 's', soldAt: [] }), ['main', 'b-titi001', 'b-kiosk01']);
  assert.deepEqual(at({ id: 's', soldAt: ['b-zoo0001'] }), [
    'main',
    'b-titi001',
    'b-kiosk01',
    'b-zoo0001',
    'b-kid0001',
    'b-stand01',
  ]);
  // Owned: the owner and every branch whose catalogue comes through it, however many steps.
  assert.deepEqual(at(own('b-titi001')), ['b-titi001', 'b-kiosk01']);
  assert.deepEqual(at(own('b-kiosk01')), ['b-kiosk01']);
  assert.deepEqual(at(own('b-zoo0001')), ['b-zoo0001', 'b-kid0001', 'b-stand01']);
  assert.deepEqual(at(own('b-kid0001')), ['b-kid0001', 'b-stand01']);
  assert.deepEqual(at(own('b-stand01')), ['b-stand01']);
  // Taking only settings from a branch does not bring its items.
  assert.deepEqual(at(own('b-gari001')), ['b-gari001']);
});

test("a branch two steps down sees the middle branch's own item for sale", () => {
  const items = [{ id: 'k', ownerBranch: 'b-kid0001', soldAt: [] }];
  const stand = chosenItemsLedger({ services: items, materials: [] }, settings, 'b-stand01');
  assert.equal(!!stand.services[0].notSoldHere, false);
  const zoo = chosenItemsLedger({ services: items, materials: [] }, settings, 'b-zoo0001');
  assert.equal(zoo.services[0].notSoldHere, true);
});
