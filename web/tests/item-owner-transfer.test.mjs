// Audit H2/H3 (27 Dec 2026): changing who owns an item keeps where it is sold unless the General
// Manager changes that too, and says beforehand what will change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { itemHistoryLines } from '../src/item-history.mjs';
import { ownerChange, sellingBranches, soldAt } from '../src/branches.mjs';

const settings = {
  branches: [
    { id: 'main', name: 'Main branch' },
    { id: 'b-titi001', name: 'Titi' },
    { id: 'b-zoo0001', name: 'Zoo Road', sells: 'chosen' },
    { id: 'b-kid0001', name: 'Kid shop', sells: 'inherit', inheritFrom: 'b-zoo0001' },
    { id: 'b-gari001', name: 'Gari', sells: 'chosen' },
    { id: 'b-store01', name: 'Store', kind: 'store' },
    { id: 'b-old0001', name: 'Old', archived: true },
  ],
};
const card = { id: 's1', description: 'Card', soldAt: ['b-zoo0001', 'b-old0001'] };
const sold = (service) => sellingBranches(settings, service);

test('giving an item to a branch keeps every branch that sells it now', () => {
  assert.deepEqual(sold(card), ['main', 'b-titi001', 'b-zoo0001', 'b-kid0001']);
  const change = ownerChange(settings, card, 'b-zoo0001');
  assert.deepEqual(change.after, change.before);
  assert.deepEqual([change.stops, change.starts], [[], []]);
  // What is saved: Zoo Road owns it and Kid shop follows Zoo Road, so only the others are listed.
  assert.deepEqual(change.picks, ['main', 'b-titi001']);
  assert.equal(soldAt(settings, { ...card, ownerBranch: 'b-zoo0001', soldAt: change.picks }, 'main'), true);
});

test('moving an item between branches keeps the old owner selling it', () => {
  const zoo = { ...card, ownerBranch: 'b-zoo0001', soldAt: [] };
  assert.deepEqual(sold(zoo), ['b-zoo0001', 'b-kid0001']);
  const change = ownerChange(settings, zoo, 'b-gari001');
  assert.deepEqual(change.picks, ['b-zoo0001']);
  assert.deepEqual(change.after, ['b-zoo0001', 'b-kid0001', 'b-gari001']);
  assert.deepEqual(change.starts, ['b-gari001']);
  assert.deepEqual(change.stops, []);
});

test('sharing an item says where it will start to be sold', () => {
  const zoo = { ...card, ownerBranch: 'b-zoo0001', soldAt: [] };
  const change = ownerChange(settings, zoo, null);
  assert.deepEqual(change.picks, ['b-zoo0001']);
  // Branches that sell everything sell every shared item.
  assert.deepEqual(change.starts, ['main', 'b-titi001']);
  assert.deepEqual(change.stops, []);
});

test('an explicit choice of branches is followed, with those below them', () => {
  const change = ownerChange(settings, card, 'b-gari001', ['main']);
  assert.deepEqual(change.after, ['main', 'b-gari001']);
  assert.deepEqual(change.stops, ['b-titi001', 'b-zoo0001', 'b-kid0001']);
  assert.deepEqual(change.starts, ['b-gari001']);
  // Which branches can be ticked, and why the others can't.
  const why = Object.fromEntries(change.choices.map((c) => [c.id, [c.on, c.fixed]]));
  assert.deepEqual(why, {
    main: [true, ''],
    'b-titi001': [false, ''],
    'b-zoo0001': [false, ''],
    'b-kid0001': [false, ''],
    'b-gari001': [true, 'owner'],
  });
  const follows = ownerChange(settings, card, 'b-zoo0001').choices.find((c) => c.id === 'b-kid0001');
  assert.deepEqual([follows.on, follows.fixed, follows.from], [true, 'follows', 'b-zoo0001']);
});

test("an item's history says who changed its owner, where it was sold, when and why", () => {
  const lines = itemHistoryLines(
    [
      {
        type: 'owner',
        at: '2026-12-27T10:00:00Z',
        by: 'Ishaq',
        from: null,
        to: 'b-zoo0001',
        soldBefore: ['main', 'b-zoo0001'],
        soldAfter: ['b-zoo0001'],
        reason: 'Only Zoo Road makes these',
      },
      { type: 'service.updated', at: '2026-12-26T10:00:00Z', by: 'Ada', description: 'Card', price: 20000 },
      { type: 'service.created', at: '2026-12-25T10:00:00Z', by: 'Ada', description: 'Cards', price: 10000 },
    ],
    { main: 'Main branch', 'b-zoo0001': 'Zoo Road' },
    (kobo) => `₦${kobo / 100}`,
  );
  assert.deepEqual(
    lines.map((l) => l.text),
    [
      'Owner changed from the business (shared) to Zoo Road. Stopped selling at Main branch. Reason: Only Zoo Road makes these',
      'Edited: name “Cards” → “Card”, price ₦100 → ₦200',
      'Added as “Cards” at ₦100',
    ],
  );
  assert.equal(lines[0].by, 'Ishaq');
});
