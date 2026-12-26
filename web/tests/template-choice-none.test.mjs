import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, id, bookTemplate } from './pricing-fixture.mjs';
import { priceTemplate, validateTemplate } from '../src/pricing-templates.mjs';

const withNone = () => {
  const t = bookTemplate();
  const paper = t.variables.find((v) => v.key === 'inner_paper');
  paper.options = [...paper.options, { value: 3, label: 'No paper' }];
  paper.max = 3;
  return validateTemplate(t);
};

test('a "none" choice costs nothing and takes nothing from stock', () => {
  const { ledger } = fixture();
  const t = withNone();
  const priced = priceTemplate(ledger, t, { sheets_per_book: 25, inner_paper: 3, cover_card: 1 }, 50);
  assert.equal(priced.expenses.find((e) => e.key === 'paper_expense').amount, '0');
  assert.equal(
    priced.stock.some((s) => s.materialId === id(3) || s.materialId === id(4)),
    false,
  );
});

test('only one option can be "none"', () => {
  const t = bookTemplate();
  const paper = t.variables.find((v) => v.key === 'inner_paper');
  paper.options = [...paper.options, { value: 3, label: 'None' }, { value: 4, label: 'Also none' }];
  paper.max = 4;
  assert.throws(() => validateTemplate(t), /only one option can be "none"/);
});

test('an item without a cost can be chosen and counts as ₦0', () => {
  const { ledger } = fixture();
  const s = ledger.services.find((x) => x.id === id(6));
  s.costing = null;
  const priced = priceTemplate(
    ledger,
    withNone(),
    { sheets_per_book: 25, inner_paper: 2, cover_card: 1 },
    50,
  );
  assert.equal(priced.expenses.find((e) => e.key === 'paper_expense').amount, '0');
  assert.equal(
    priced.stock.some((x) => x.materialId === id(4)),
    true,
  );
});
