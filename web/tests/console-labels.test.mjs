import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { actionLabels } from '../src/console/console-labels.mjs';

// Actions built from a prefix and a variable, with every value the server lets through.
const built = {
  'staff.': ['edit', 'grant', 'revoke', 'archive', 'restore'],
  'device.': ['sign-out', 'cancel-sign-out', 'fresh-copy', 'cancel-fresh-copy', 'forget'],
  'problem.': ['resolve', 'reopen'],
};

test('every action the console logs has a label in the Activity log (console audit C-24)', () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const sql = readdirSync(dir)
    .map((f) => readFileSync(new URL(f, dir), 'utf8'))
    .join('\n');
  const functions = ['console-team', 'console-staff']
    .map((f) => readFileSync(new URL(`../supabase/functions/${f}/index.ts`, import.meta.url), 'utf8'))
    .join('\n');
  const actions = new Set();
  for (const [, action] of sql.matchAll(/console_log\([^,]+,\s*'([a-z_]+\.[a-z_-]*)'/g)) {
    if (action.endsWith('.')) {
      assert.ok(built[action], `${action} is built from a variable: list its values in this test`);
      for (const rest of built[action]) actions.add(action + rest);
    } else actions.add(action);
  }
  for (const [, action] of functions.matchAll(/'((?:team|staff)\.[a-z_]+)'/g)) actions.add(action);
  const missing = [...actions].filter((a) => !actionLabels[a]);
  assert.deepEqual(missing, []);
});
