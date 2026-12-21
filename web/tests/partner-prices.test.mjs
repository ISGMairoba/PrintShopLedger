import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, id, actor } from './pricing-fixture.mjs';
import { prepareCheckout, applyCheckout, quoteLine } from '../src/checkout.mjs';
import { setPartnerPricing, savePartnerRate, checkoutServices } from '../src/partner-prices.mjs';
import { pricedCart } from '../src/quick-sale.mjs';

const settings = { features: { Partners: true } };
const base = { id: id(99), customerId: id(2), baseVersion: 0, price: 30000, variantPicks: {} };
test('Partner configuration is independent of quantity and preserves formula costs and stock', () => {
  setPartnerPricing(settings);
  const { ledger, line, input } = fixture();
  const rate = { ...base, serviceId: line.serviceId, template: true, inputs: line.templateInputs };
  const next = savePartnerRate(ledger, rate);
  const sale = prepareCheckout(next, input, actor);
  const job = sale.data.jobs[0];
  assert.equal(job.amount, 1500000);
  assert.equal(job.unitPrice, 30000);
  assert.ok(job.templateSnapshot.stock.length);
  assert.equal(applyCheckout(next, sale).jobs[0].amount, 1500000);
  assert.equal(quoteLine(next, { ...line, quantity: 100 }, false, id(2)).amount, 3000000);
  assert.equal(quoteLine(next, line, false, id(3)).amount, 2880000);
  assert.equal(
    quoteLine(
      next,
      { ...line, templateInputs: { ...line.templateInputs, sheets_per_book: 30 } },
      false,
      id(2),
    ).partnerPriceId,
    undefined,
  );
  assert.throws(() => savePartnerRate(next, { ...rate, id: id(80) }), /existing price/);
  setPartnerPricing({ features: { Partners: true, 'Partner stock required': true } });
  assert.equal(quoteLine(next, line, false, id(2)).amount, 2880000);
  assert.equal(
    quoteLine({ ...next, partnerItems: [{ customerId: id(2), status: 'active' }] }, line, false, id(2))
      .amount,
    1500000,
  );
});
test('Manual and shelf prices stay customer specific and respect the feature switch', () => {
  setPartnerPricing(settings);
  const { ledger } = fixture();
  ledger.services.push({ id: id(78), description: 'Cutting', materialId: null, customPrice: true, price: 0 });
  assert.ok(checkoutServices(ledger).some((s) => s.id === id(78)));
  assert.ok(!checkoutServices(ledger).some((s) => s.private));
  const rate = { ...base, serviceId: id(78), template: false, inputs: {} };
  const next = savePartnerRate(ledger, rate);
  const line = { serviceId: id(78), description: 'Cut', source: 'Shop', unitPrice: 8800, quantity: 2 };
  assert.equal(quoteLine(next, line, false, id(2)).amount, 60000);
  assert.equal(quoteLine(next, line, false, id(3)).amount, 17600);
  const stock = savePartnerRate(next, { ...rate, id: id(100), serviceId: id(7) });
  assert.equal(pricedCart(stock, [{ serviceId: id(7), quantity: 3 }], { customerId: id(2) }).total, 90000);
  setPartnerPricing({});
  assert.equal(quoteLine(next, line, false, id(2)).amount, 17600);
});
