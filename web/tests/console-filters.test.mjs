import test from 'node:test';
import assert from 'node:assert/strict';
import { findActivity, findBusinesses } from '../src/console/console-filters.mjs';

const now = Date.parse('2026-12-25T12:00:00Z');
const day = 86400000;
const at = (offset) => new Date(now + offset).toISOString();
const list = [
  {
    name: 'SMGraphics',
    ownerEmail: 'smg@x.com',
    problems: 2,
    expiresAt: at(5 * day),
    subscription: 'active',
    lastActivity: at(-60000),
    sales30: 900,
  },
  {
    name: 'Packrium',
    ownerEmail: 'packrium@gmail.com',
    problems: 0,
    expiresAt: null,
    subscription: 'expired',
    lastActivity: at(-20 * day),
    sales30: 0,
  },
  {
    name: 'Mairoba Studios',
    ownerEmail: 'm@x.com',
    problems: 0,
    expiresAt: at(40 * day),
    subscription: 'active',
    lastActivity: at(-2 * day),
    sales30: 400,
  },
];
const names = (rows) => rows.map((b) => b.name);

test('business filters, search and sort (console audit C-14)', () => {
  assert.deepEqual(names(findBusinesses(list, {}, now)), ['Mairoba Studios', 'Packrium', 'SMGraphics']);
  assert.deepEqual(names(findBusinesses(list, { show: 'problems' }, now)), ['SMGraphics']);
  assert.deepEqual(names(findBusinesses(list, { show: 'renewing' }, now)), ['SMGraphics']);
  assert.deepEqual(names(findBusinesses(list, { show: 'lapsed' }, now)), ['Packrium']);
  assert.deepEqual(names(findBusinesses(list, { show: 'quiet' }, now)), ['Packrium']);
  assert.deepEqual(names(findBusinesses(list, { query: 'GMAIL' }, now)), ['Packrium']);
  const busiestFirst = ['SMGraphics', 'Mairoba Studios', 'Packrium'];
  for (const sort of ['sales', 'renews', 'activity'])
    assert.deepEqual(names(findBusinesses(list, { sort }, now)), busiestFirst);
});

test('activity filters (console audit C-23)', () => {
  const rows = [
    {
      id: '1',
      shopId: 's1',
      business: 'SMGraphics',
      actorName: 'Ishak',
      action: 'staff.archive',
      reason: 'Left',
      details: { staff: 'Ada' },
    },
    {
      id: '2',
      shopId: 's2',
      business: 'Packrium',
      actorName: 'Imam',
      action: 'business.reset',
      reason: 'Start again',
      details: {},
    },
    {
      id: '3',
      shopId: 's1',
      business: 'SMGraphics',
      actorName: 'Imam',
      action: 'device.sign-out',
      reason: null,
      details: {},
    },
  ];
  const labels = { 'staff.archive': 'Archived a staff account' };
  const ids = (out) => out.map((a) => a.id);
  assert.deepEqual(ids(findActivity(rows, { shopId: 's1' }, labels)), ['1', '3']);
  assert.deepEqual(ids(findActivity(rows, { actor: 'Imam' }, labels)), ['2', '3']);
  assert.deepEqual(ids(findActivity(rows, { kind: 'business' }, labels)), ['2']);
  assert.deepEqual(ids(findActivity(rows, { query: 'archived ada' }, labels)), ['1']);
});
