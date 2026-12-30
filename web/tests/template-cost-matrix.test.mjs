// Audit, Phase 2 item 6 (27 Dec 2026): every pair of costing methods in one template. The database
// checks the same cases exactly (supabase/tests/template_cost_matrix.sql).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { file, fixtureSql, items, matrix } from '../scripts/make-template-cost-matrix.mjs';
import { snapshotUnknownCosts } from '../src/pricing-templates.mjs';
import { jobCost } from '../src/profit.mjs';

const { ledger, cases } = matrix();

test('unknown costs are found exactly, never block the price, and make the profit incomplete', () => {
  // Nothing known: no cost at all, or a cost that needs a material whose cost is not known.
  const unknown = (name) => name === 'No cost' || name.startsWith('Not known:');
  const byId = new Map(items.map((s) => [s.id, s]));
  assert.equal(cases.length, (items.length + 1) ** 2);
  for (const { quantity, snapshot } of cases) {
    const picked = (key) =>
      snapshot.template.variables
        .find((v) => v.key === key)
        .options.find((o) => o.value === snapshot.inputs[key]);
    const used = [picked('film'), ...(quantity > 5 ? [picked('board')] : [])]
      .map((o) => byId.get(o.serviceId)?.name)
      .filter((n) => n && unknown(n));
    // The template always names one item with an unknown part.
    const expected = [...new Set([...used, 'Not known: material and more'])].sort();
    const found = snapshotUnknownCosts(snapshot, quantity).map((u) => byId.get(u.serviceId).name);
    assert.deepEqual([...new Set(found)].sort(), expected, JSON.stringify(snapshot.inputs));
    assert.ok(snapshot.price.amount > 0);
    const job = { id: 'j', quantity, templateSnapshot: snapshot, amount: snapshot.price.amount };
    assert.equal(jobCost(ledger, job).known, false);
  }
});

test('the database fixture is up to date (node scripts/make-template-cost-matrix.mjs)', () => {
  assert.equal(readFileSync(file, 'utf8') === fixtureSql(), true);
});
