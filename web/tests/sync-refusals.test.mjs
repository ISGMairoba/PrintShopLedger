import test from 'node:test';
import assert from 'node:assert/strict';
import { isRefusal, keepRefusals, noteRefusal } from '../src/sync-refusals.mjs';

test('only a real refusal of the change counts, not the network or access', () => {
  assert.equal(isRefusal({ code: 'P0001', message: 'Customer not found' }), true);
  assert.equal(isRefusal({ code: '22P02', message: 'invalid input syntax for type json' }), true);
  assert.equal(isRefusal({ code: '23505', message: 'duplicate key' }), true);
  assert.equal(isRefusal({ code: 'P0001', message: 'Business access denied' }), false);
  assert.equal(isRefusal({ code: 'PSLSB', message: "This business's subscription has ended." }), false);
  assert.equal(isRefusal({ code: '42501', message: 'Not allowed' }), false);
  assert.equal(isRefusal({ code: '57014', message: 'canceling statement due to statement timeout' }), false);
  assert.equal(isRefusal({ code: 'PGRST301', message: 'JWT expired' }), false);
  assert.equal(isRefusal({ code: '', message: 'TypeError: Failed to fetch' }), false);
  assert.equal(isRefusal(null), false);
});

test('a change is held only after 5 refusals over at least 30 minutes', () => {
  const start = Date.parse('2026-12-25T10:00:00Z');
  let refusals;
  let hold = false;
  for (let n = 0; n < 5; n++) {
    ({ refusals, hold } = noteRefusal(refusals, 'e1', 'Customer not found', new Date(start + n * 60000)));
  }
  assert.equal(refusals.e1.count, 5);
  assert.equal(hold, false, '5 refusals in 4 minutes: a passing server problem, keep trying');
  ({ refusals, hold } = noteRefusal(refusals, 'e1', 'Customer not found', new Date(start + 31 * 60000)));
  assert.equal(hold, true);
  assert.equal(refusals.e1.firstAt, '2026-12-25T10:00:00.000Z');
  assert.deepEqual(Object.keys(keepRefusals(refusals, ['e2'])), []);
  assert.deepEqual(Object.keys(keepRefusals(refusals, ['e1', 'e2'])), ['e1']);
});
