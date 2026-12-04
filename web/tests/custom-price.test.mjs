import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookTemplate, fixture, id } from './pricing-fixture.mjs';
import { quoteLine } from '../src/checkout.mjs';
import { priceQuotation } from '../src/quotations.mjs';
import {
  customRankOf,
  customTemplateFrom,
  savedFromCustom,
  validatePricingSettings,
} from '../src/pricing-templates.mjs';

const line = (custom, extra = {}) => ({
  id: id(71),
  serviceId: custom.id,
  customTemplate: custom,
  description: 'Books with gold foil',
  quantity: 50,
  source: 'In shop / USB',
  sourceNote: '',
  templateInputs: { sheets_per_book: 25, inner_paper: 1, cover_card: 1 },
  templateStockIds: {},
  ...extra,
});

test('Custom price: a copy of a saved template for one job; the saved one is not changed', () => {
  const saved = bookTemplate();
  const copy = customTemplateFrom(saved);
  assert.notEqual(copy.id, saved.id);
  assert.equal(copy.custom, true);
  assert.equal(copy.version, 1);
  assert.equal(copy.name, 'Books (custom)');
  copy.pricing.rate = 60;
  assert.equal(saved.pricing.rate, 30);
  const scratch = customTemplateFrom();
  assert.equal(scratch.name, '');
  assert.equal(scratch.variables[0].key, 'quantity');
});

test('Custom price: priced from its own template, kept in the job, not sent twice', () => {
  const { ledger } = fixture();
  const custom = { ...customTemplateFrom(bookTemplate()), pricing: { ...bookTemplate().pricing, rate: 60 } };
  const plain = quoteLine(ledger, line({ ...custom, pricing: bookTemplate().pricing }));
  const priced = quoteLine(ledger, line(custom));
  assert.ok(priced.amount > plain.amount, 'more margin, higher price');
  assert.equal(priced.templateSnapshot.template.custom, true);
  assert.equal(priced.templateSnapshot.template.id, custom.id);
  assert.equal(priced.serviceId, custom.id);
  assert.equal('customTemplate' in priced, false);
  // Back from a quotation or a held sale: the snapshot's own template prices it.
  const again = quoteLine(
    ledger,
    line(custom, { customTemplate: undefined, templateSnapshot: priced.templateSnapshot }),
  );
  assert.equal(again.amount, priced.amount);
  // Quotations price it the same way.
  assert.equal(priceQuotation(ledger, [line(custom)]).total, priced.amount);
});

test('Custom price: Save as a template gives it a new id and a free name', () => {
  const custom = { ...customTemplateFrom(bookTemplate()), name: 'Books (custom)' };
  const kept = savedFromCustom(custom, [bookTemplate()]);
  assert.equal('custom' in kept, false);
  assert.notEqual(kept.id, custom.id);
  assert.equal(kept.name, 'Books 2');
  assert.equal(
    savedFromCustom({ ...custom, name: 'Gold foil books' }, [bookTemplate()]).name,
    'Gold foil books',
  );
});

test('Custom price: who may build one (Admins and above unless set)', () => {
  assert.equal(customRankOf(undefined), 2);
  assert.equal(customRankOf(validatePricingSettings({ enabled: true, templates: [] })), 2);
  assert.equal(customRankOf(validatePricingSettings({ enabled: true, templates: [], customRank: 3 })), 3);
  assert.throws(() => validatePricingSettings({ enabled: true, templates: [], customRank: 9 }));
  assert.equal('customRank' in validatePricingSettings({ enabled: true, templates: [] }), false);
});
