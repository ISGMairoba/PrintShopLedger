// A copy without costs still prices every template exactly, and never reads a hidden cost as none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyLedger } from '../src/domain.mjs';
import { normalizeLedger } from '../src/materials.mjs';
import { priceTemplate, validateTemplate } from '../src/pricing-templates.mjs';
import { mergeChanges } from '../src/sync-delta.mjs';
import { HIDDEN_COST } from '../src/hidden-costs.mjs';
import { sql } from '../scripts/make-hidden-costs-test.mjs';
import * as fixture from './fixtures/hidden-costs.mjs';

const full = normalizeLedger({ ...emptyLedger(), ...fixture.ledger });
/** What such a device receives (private.visible_ledger). */
const given = () => ({
  ...emptyLedger(),
  services: fixture.ledger.services.map((s) => ({
    ...s,
    costing: s.costing?.key ? { key: s.costing.key } : null,
  })),
  materials: fixture.ledger.materials.map(({ costPrice: _c, ...m }) => m),
  moneyHidden: { costs: true, profit: true },
  templateCosts: fixture.templateCosts,
});
const templates = fixture.templates.map(validateTemplate);

test('every template in use prices exactly the same from the costs given', () => {
  const copy = normalizeLedger(given());
  let priced = 0;
  for (const template of templates.filter((t) => !t.archived))
    for (const option of template.variables[1]?.options ?? [null])
      for (const quantity of [1, 7, 1500]) {
        const inputs = option ? { stockitem: option.value } : {};
        const price = (ledger) => priceTemplate(ledger, template, inputs, quantity);
        assert.deepEqual(price(copy), price(full), `${template.name}, ${option?.label}, ${quantity}`);
        priced++;
      }
  assert.equal(priced, 15);
});

test('other costs are not on the device, and are refused rather than counted as nothing', () => {
  const copy = normalizeLedger(given());
  assert.doesNotMatch(JSON.stringify(copy), /8765/);
  assert.throws(() => priceTemplate(copy, templates[2], {}, 1), { message: HIDDEN_COST });
  const custom = validateTemplate({
    ...fixture.templates[0],
    expenses: [{ ...fixture.templates[0].expenses[0], formula: 'secret * quantity' }],
  });
  assert.throws(() => priceTemplate(copy, custom, {}, 1), { message: HIDDEN_COST });
  assert.ok(priceTemplate(full, custom, {}, 1).price.amount > 0);
});

test('a later change replaces the costs given, and rows from an older copy lose theirs', () => {
  let copy = normalizeLedger(given());
  // The templates stop using anything: the next sync says so.
  copy = normalizeLedger(mergeChanges(copy, { templateCosts: [] }));
  assert.doesNotMatch(JSON.stringify([copy.services, copy.materials]), /amount|costPrice/);
  // Waiting work puts back an item from the copy kept before the permission was taken away.
  copy = normalizeLedger({
    ...copy,
    services: [...copy.services, { ...fixture.ledger.services[7], id: 'x' }],
  });
  assert.doesNotMatch(JSON.stringify(copy), /8765/);
  // Someone who sees costs is not touched.
  assert.deepEqual(normalizeLedger(full).services, full.services);
});

test('the database test is up to date with the fixture', () => {
  assert.equal(
    readFileSync(new URL('../supabase/tests/hidden_template_costs.sql', import.meta.url), 'utf8'),
    sql,
  );
});
