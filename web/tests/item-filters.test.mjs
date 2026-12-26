import test from 'node:test';
import assert from 'node:assert/strict';
import { itemFilterChoices, itemType, passesItemFilters } from '../src/item-filters.mjs';

const items = [
  { id: 'a', category: 'Bags', tags: ['paper', 'A3'], materialId: 'm1' },
  { id: 'b', category: 'bags', tags: ['paper'], materialId: null },
  { id: 'c', category: '', tags: [], materialId: null, private: true },
];

test('category, every chosen tag and type must match', () => {
  const ids = (f) => items.filter((s) => passesItemFilters(s, f)).map((s) => s.id);
  assert.deepEqual(ids({ category: 'Bags' }), ['a', 'b']);
  assert.deepEqual(ids({ category: '-' }), ['c']);
  assert.deepEqual(ids({ tags: ['paper', 'a3'] }), ['a']);
  assert.deepEqual(ids({ type: 'stock' }), ['a']);
  assert.deepEqual(ids({ type: 'private' }), ['c']);
  assert.deepEqual(ids({}), ['a', 'b', 'c']);
});

test('choices list categories and tags once, alphabetically', () => {
  const { categories, tags } = itemFilterChoices(items);
  assert.deepEqual(categories, ['bags']);
  assert.deepEqual(tags, ['A3', 'paper']);
  assert.equal(itemType(items[1]), 'service');
});
