import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookTemplate, fixture, id, actor } from './pricing-fixture.mjs';
import { accountToken, applyCheckout, quoteLine } from '../src/checkout.mjs';
import { applySaleAdjustment } from '../src/sale-adjustments.mjs';
import { serviceChangeEvent } from '../src/service-change.mjs';
import { customTemplateFrom, validatePricingSettings, validateTemplate } from '../src/pricing-templates.mjs';
import { priceQuotation, quotationCheckout } from '../src/quotations.mjs';
import { applyFieldEvent, calledAsEvent, displayEvent } from '../src/item-fields.mjs';
import { featureOn } from '../src/business-type.mjs';
import { setAmountsHidden, maskAmounts } from '../src/amounts.mjs';
import {
  RETAIL_ONLY,
  activeLists,
  cleanListPrices,
  customerList,
  listIdFor,
  listedService,
  listsUsed,
  maySwitchList,
  onPriceList,
  setPriceLists,
  validListRates,
  validPriceLists,
} from '../src/price-lists.mjs';

const settings = (extra = {}) => ({
  features: { 'Price lists': true },
  priceLists: {
    lists: [
      { id: 'wholesale', name: 'Wholesale', archived: false },
      { id: 'old', name: 'Old', archived: true },
    ],
    switchRank: 2,
    belowMinimum: 'retail',
    ...extra,
  },
});
const flyer = {
  id: id(50),
  description: 'Flyers',
  materialId: null,
  price: 10000,
  version: 1,
  listPrices: { wholesale: { price: 7000, min: 100, tiers: [{ from: 500, price: 6000 }] } },
};
const ledgerWithFlyer = () => {
  const { ledger } = fixture();
  return { ...ledger, services: [...ledger.services, flyer] };
};
const line = (quantity, priceList = 'wholesale') => ({
  id: id(101),
  serviceId: id(50),
  description: 'Flyers',
  quantity,
  source: 'In shop / USB',
  sourceNote: '',
  priceList,
});

test('Price lists: off unless turned on; settings checked like the server', () => {
  assert.equal(featureOn({ businessType: 'both' }, 'Price lists'), false);
  assert.equal(featureOn({ businessType: 'both', features: { 'Price lists': true } }, 'Price lists'), true);
  assert.deepEqual(validPriceLists(undefined).lists[0], {
    id: 'wholesale',
    name: 'Wholesale',
    archived: false,
  });
  assert.throws(() => validPriceLists({ lists: [{ id: 'x', name: 'Retail' }] }), /Retail/);
  assert.throws(
    () =>
      validPriceLists({
        lists: [
          { id: 'a', name: 'Trade' },
          { id: 'b', name: 'trade' },
        ],
      }),
    /two price lists/,
  );
  assert.equal(listIdFor('Big Buyers!', ['big-buyers']), 'big-buyers-2');
  setPriceLists(settings(), 1);
  assert.deepEqual(
    activeLists().map((l) => l.id),
    ['wholesale'],
  );
  assert.equal(maySwitchList(), false, 'a cashier keeps the customer’s list');
  assert.equal(maySwitchList(2), true);
  assert.equal(customerList({ priceList: 'wholesale' }), 'wholesale');
  assert.equal(customerList({ priceList: 'old' }), '', 'a removed list sells at retail');
  setPriceLists({ ...settings(), features: {} }, 5);
  assert.equal(activeLists().length, 0);
  assert.equal(customerList({ priceList: 'wholesale' }), '');
});

test('Price lists: an item on a list uses its price and ranges from the minimum; retail below it', () => {
  setPriceLists(settings(), 5);
  const ledger = ledgerWithFlyer();
  assert.equal(quoteLine(ledger, line(200)).amount, 200 * 7000);
  assert.equal(quoteLine(ledger, line(200)).priceList, 'wholesale');
  assert.equal(quoteLine(ledger, line(600)).amount, 600 * 6000);
  assert.equal(quoteLine(ledger, line(50)).amount, 50 * 10000, 'below the minimum: retail');
  assert.equal(quoteLine(ledger, line(50, '')).amount, 50 * 10000);
  assert.equal('priceList' in quoteLine(ledger, line(50, '')), false);
  assert.equal(listedService(flyer, 'wholesale', 50).below, 100);
  // An item without a wholesale price sells at retail on the list.
  assert.equal(listedService({ ...flyer, listPrices: {} }, 'wholesale', 500).service.price, 10000);
  setPriceLists(settings({ belowMinimum: 'block' }), 5);
  assert.throws(() => quoteLine(ledger, line(50)), /Wholesale price for Flyers starts at 100/);
  setPriceLists({ ...settings(), features: {} }, 5);
  assert.throws(() => quoteLine(ledger, line(200)), /no longer available/);
});

test('Price lists: quotations keep the list, and the order made from one stays on it', () => {
  setPriceLists(settings(), 5);
  const ledger = ledgerWithFlyer();
  const priced = priceQuotation(ledger, [line(200)]);
  assert.equal(priced.total, 200 * 7000);
  assert.equal(priced.lines[0].priceList, 'wholesale');
  assert.deepEqual(listsUsed(priced.lines), ['wholesale']);
  const start = quotationCheckout(ledger, {
    customerId: id(2),
    customerName: 'x',
    customerPhone: '',
    ...priced,
  });
  assert.equal(start.changes.length, 0);
  assert.equal(start.lines[0].priceList, 'wholesale');
});

test('Price lists: a template has its own profit rate on a list', () => {
  setPriceLists(settings(), 5);
  const { ledger, line: bookLine } = fixture();
  const book = validateTemplate({
    ...bookTemplate(),
    pricing: { ...bookTemplate().pricing, listRates: { wholesale: { rate: '15', floor: '' } } },
  });
  assert.deepEqual(book.pricing.listRates, { wholesale: { rate: 15, floor: 15 } });
  const l = { ...ledger, pricing: validatePricingSettings({ enabled: true, templates: [book] }) };
  const retail = quoteLine(l, bookLine);
  const wholesale = quoteLine(l, { ...bookLine, priceList: 'wholesale' });
  assert.ok(wholesale.amount < retail.amount);
  assert.equal(wholesale.templateSnapshot.priceList, 'wholesale');
  assert.equal(wholesale.templateSnapshot.template.pricing.rate, 15);
  assert.throws(() => validListRates({ wholesale: { rate: 10, floor: 20 } }), /minimum rate/);
});

test('Price lists: set with the item and the customer fields, as the server takes them', () => {
  setPriceLists(settings(), 5);
  let ledger = ledgerWithFlyer();
  const e = displayEvent(
    flyer,
    { listPrices: { wholesale: { price: 5000, tiers: [], packs: [], min: 0 } } },
    actor,
  );
  assert.deepEqual(e.data.listPrices, { wholesale: { price: 5000 } });
  ledger = applyFieldEvent(ledger, e);
  assert.equal(ledger.services.find((s) => s.id === id(50)).listPrices.wholesale.price, 5000);
  assert.throws(() => cleanListPrices({ wholesale: { price: -1 } }), /Wholesale price/);
  const c = calledAsEvent(ledger.customers[0], '', actor, undefined, 'wholesale');
  ledger = applyFieldEvent(ledger, c);
  assert.equal(ledger.customers[0].priceList, 'wholesale');
  // "Called as" alone leaves the list as it is.
  ledger = applyFieldEvent(ledger, calledAsEvent(ledger.customers[0], 'Boss', actor));
  assert.equal(ledger.customers[0].priceList, 'wholesale');
});

test('Price lists: reports filter sales by list', () => {
  setPriceLists(settings(), 5);
  const l = { jobs: [{ id: 'a', priceList: 'wholesale' }, { id: 'b' }] };
  assert.deepEqual(
    onPriceList(l, 'wholesale').jobs.map((j) => j.id),
    ['a'],
  );
  assert.deepEqual(
    onPriceList(l, RETAIL_ONLY).jobs.map((j) => j.id),
    ['b'],
  );
  assert.equal(onPriceList(l, ''), l);
});

test('Custom price in Sale adjustments: a job changed to a one-time template', () => {
  setPriceLists({}, 5);
  const { ledger, event } = fixture();
  const l = applyCheckout(ledger, event);
  const job = l.jobs[0];
  const custom = { ...customTemplateFrom(bookTemplate()), pricing: { ...bookTemplate().pricing, rate: 60 } };
  const change = serviceChangeEvent(
    l,
    job,
    {
      reason: 'Gold foil added',
      stockMode: 'reconcile',
      description: job.description,
      target: 'template',
      serviceId: custom.id,
      quantity: 50,
      templateInputs: { sheets_per_book: 25, inner_paper: 1, cover_card: 1 },
      customTemplate: custom,
    },
    actor,
    accountToken(l, job.customerId),
    '2026-10-14T08:00:00Z',
  );
  assert.equal(change.data.templateSnapshot.template.custom, true);
  assert.equal('customTemplate' in change.data, false, 'travels in its snapshot only');
  const after = applySaleAdjustment(l, change);
  const changed = after.jobs[0];
  assert.equal(changed.serviceId, custom.id);
  assert.ok(changed.amount > job.amount);
});

test('Hide amounts: pack and range labels are masked on screen', () => {
  setAmountsHidden(true);
  assert.equal(maskAmounts('25 for ₦1,500.00 · from 26: ₦80.00'), '25 for ₦ •••• · from 26: ₦ ••••');
  setAmountsHidden(false);
  assert.equal(maskAmounts('25 for ₦1,500.00'), '25 for ₦1,500.00');
});
