import test from 'node:test';
import assert from 'node:assert/strict';
import {
  itemFilterChoices,
  itemType,
  passesItemFilters,
  rememberFilters,
  rememberedFilters,
  toggleTag,
  usableFilters,
} from '../src/item-filters.mjs';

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

test('a renamed or deleted tag or category does not leave the page empty', () => {
  const chosen = { category: 'BAGS', tags: ['Paper', 'gone'], type: 'stock' };
  const usable = usableFilters(items, chosen);
  assert.deepEqual(usable, { category: 'bags', tags: ['paper'], type: 'stock' });
  assert.equal(items.filter((s) => passesItemFilters(s, usable)).length, 1);
  assert.equal(usableFilters(items, usable), usable, 'nothing to change: the same object');
  assert.deepEqual(usableFilters(items, { category: 'Gone', tags: [], type: '' }).category, '');
  assert.equal(usableFilters(items, { category: '-', tags: [], type: '' }).category, '-');
  assert.equal(usableFilters(items.slice(0, 2), { category: '-', tags: [], type: '' }).category, '');
});

test('a tag is chosen, then taken off', () => {
  assert.deepEqual(toggleTag(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggleTag(['a', 'B'], 'b'), ['a']);
});

test('filters are kept apart by user, business, branch and page', () => {
  const store = new Map([['psl:item-filters:services', '{"tags":["old"]}']]);
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  try {
    const none = { category: '', tags: [], type: '' };
    const mine = { category: '', tags: ['paper'], type: '' };
    assert.deepEqual(rememberedFilters('services', 'u1:s1:main'), none);
    rememberFilters('services', mine, 'u1:s1:main');
    assert.deepEqual(rememberedFilters('services', 'u1:s1:main'), mine);
    for (const [page, scope] of [
      ['products', 'u1:s1:main'],
      ['services', 'u1:s1:zoo'],
      ['services', 'u1:s2:main'],
      ['services', 'u2:s1:main'],
    ])
      assert.deepEqual(rememberedFilters(page, scope), none);
    assert.equal(store.has('psl:item-filters:services'), false);
  } finally {
    delete globalThis.localStorage;
  }
});
