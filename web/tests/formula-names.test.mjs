// Pricing Templates section on Services and Products (owner's list, 26 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { bookTemplate, fixture } from './pricing-fixture.mjs';
import { allTemplates, formulaNameProblem, templatesUsing, withFormulaName } from '../src/formula-names.mjs';
import { priceTemplate, suggestCostKey, validCosting, validateTemplate } from '../src/pricing-templates.mjs';
import { formulaNames } from '../src/pricing-formulas.mjs';
import { productEditEvents } from '../src/product-edit.mjs';
import { variantEditEvents } from '../src/variants.mjs';

const actor = { id: 'u', label: 'Owner' };
const template = validateTemplate(bookTemplate());
const inUse = [...template.computed, ...template.expenses]
  .flatMap((f) => formulaNames(f.expression))
  .find((n) => fixture().ledger.services.some((s) => s.costing?.key === n));

test('a name is suggested from the product name, unique and valid', () => {
  assert.equal(suggestCostKey('A4 Art Card 300gsm', []), 'a4_art_card_300gsm');
  const taken = [{ id: 'x', costing: { key: 'a4_art_card_300gsm' } }];
  assert.equal(suggestCostKey('A4 Art Card 300gsm', taken), 'a4_art_card_300gsm_2');
  assert.match(
    formulaNameProblem('a4_art_card_300gsm', { services: [{ ...taken[0], description: 'Card' }] }),
    /already used by Card/,
  );
  assert.notEqual(formulaNameProblem('quantity', {}), '');
  assert.notEqual(formulaNameProblem('card_price', {}), '');
  assert.equal(formulaNameProblem('', {}), '');
});

test('a name an active template uses is protected; an archived template does not hold it', () => {
  assert.ok(inUse, 'the fixture template names an item');
  assert.match(
    formulaNameProblem('new_name', { templates: [template], was: inUse }),
    /Change the formulas there first/,
  );
  assert.match(formulaNameProblem('', { templates: [template], was: inUse }), /Change the formulas/);
  assert.equal(formulaNameProblem(inUse, { templates: [template], was: inUse }), '');
  assert.equal(templatesUsing([{ ...template, archived: true }], inUse).length, 0);
  const branch = {
    pricing: { templates: [] },
    branchSettings: { b1: { pricing: { pricing: { templates: [template] } } } },
  };
  assert.equal(templatesUsing(allTemplates(branch), inUse).length, 1);
});

test('name and cost are independent', () => {
  assert.deepEqual(withFormulaName({ key: 'a', amount: 5, per: 1 }, ''), { amount: 5, per: 1 });
  assert.deepEqual(withFormulaName(null, 'a'), { key: 'a' });
  assert.equal(withFormulaName({ key: 'a' }, ''), null);
  assert.deepEqual(validCosting({ amount: 500, per: 1 }), { amount: 500, per: 1 });
  assert.deepEqual(validCosting({ key: 'a' }), { key: 'a' });
});

test('two items can have a cost without a name', () => {
  const { ledger } = fixture();
  const [a, b] = ledger.services;
  a.costing = { amount: 100, per: 1 };
  b.costing = { amount: 200, per: 1 };
  assert.doesNotThrow(() =>
    productEditEvents(ledger, a.id, { name: a.description + ' x', price: a.price }, actor),
  );
});

test('renaming a product keeps its formula name; the name can be set alone', () => {
  const { ledger } = fixture();
  const s = ledger.services.find((x) => x.costing?.key);
  const renamed = productEditEvents(ledger, s.id, { name: 'Another name', price: s.price }, actor).events[0];
  assert.equal(renamed.data.costing.key, s.costing.key);
  const named = productEditEvents(
    ledger,
    s.id,
    { name: s.description, price: s.price, costing: withFormulaName(s.costing, 'my_name') },
    actor,
  );
  assert.equal(named.events[0].data.costing.key, 'my_name');
  assert.equal(named.events[0].data.costing.amount, s.costing.amount);
  assert.ok(named.summary.some((x) => /formula name/i.test(x)));
});

test('each variant has its own formula name', () => {
  const { ledger } = fixture();
  const material = (id) => ({ ...ledger.materials[0], id, name: id, version: 1, archived: false });
  const make = (id, variantName) => ({
    ...ledger.services[0],
    id,
    description: `Envelope — ${variantName}`,
    variantGroup: '10000000-0000-4000-8000-0000000000aa',
    variantName,
    materialId: id + '-m',
    costing: null,
    version: 1,
    archived: false,
    packPrices: [],
    priceTiers: [],
  });
  const l = {
    ...ledger,
    materials: [material('v1-m'), material('v2-m')],
    services: [make('v1', 'Pink'), make('v2', 'Blue')],
  };
  const { events } = variantEditEvents(
    l,
    'v1',
    { name: 'Envelope', price: l.services[0].price, packPrices: [], costing: { key: 'envelope_pink' } },
    actor,
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].data.id, 'v1');
  assert.equal(events[0].data.costing.key, 'envelope_pink');
});

test('a price can be named without a cost', () => {
  const { ledger } = fixture();
  assert.ok(priceTemplate(ledger, template, { sheets_per_book: 25, inner_paper: 1, cover_card: 1 }, 50));
});
