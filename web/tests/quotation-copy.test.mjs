// Audit Q1/Q2 (27 Dec 2026): what a duplicated quotation says about prices.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyQuotationLines, copyPriceNote, previousPrice } from '../src/quotation-copy.mjs';

const money = (kobo) => `₦${kobo / 100}`;
const quote = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  total: 60000,
  lines: [
    { id: 'l1', serviceId: 'card', unitPrice: 10000 },
    { id: 'l2', serviceId: 'card', unitPrice: 20000 },
    { id: 'l3', serviceId: 'flyer', unitPrice: 30000 },
  ],
};
let n = 0;
const copy = () => copyQuotationLines(quote, () => `n${++n}`);

test('when pricing fails it never says prices are the same', () => {
  const { origins } = copy();
  const note = copyPriceNote({ quote, origins, items: [], priced: null, error: 'Choose a service.', money });
  assert.doesNotMatch(note, /same as before/);
  assert.match(note, /could not be worked out/);
  assert.match(note, /Choose a service\./);
  assert.match(note, /₦600/);
});

test('each line is compared with the line it was copied from', () => {
  const { ids, origins } = copy();
  const now = (id, serviceId, unitPrice) => previousPrice(origins, { id, serviceId }, { unitPrice });
  // The same item twice, at different prices.
  assert.equal(now(ids[0], 'card', 10000), null);
  assert.equal(now(ids[1], 'card', 10000), 20000);
  // The first line removed: the others keep their own old price.
  const left = ids.slice(1);
  assert.equal(now(left[0], 'card', 25000), 20000);
  assert.equal(now(left[1], 'flyer', 30000), null);
  // Reordered: nothing changes.
  for (const id of [...ids].reverse()) {
    const line = origins.get(id);
    assert.equal(now(id, line.serviceId, line.unitPrice), null);
  }
  // Another item chosen on the line, or a new line: there is no old price.
  assert.equal(now(ids[0], 'flyer', 500), null);
  assert.equal(now('added', 'card', 500), null);
});

test('the note says what changed, even when the total did not', () => {
  const { ids, origins } = copy();
  const items = ids.map((id, i) => ({ id, serviceId: quote.lines[i].serviceId }));
  const note = (prices, total) =>
    copyPriceNote({
      quote,
      origins,
      items,
      priced: { total, lines: prices.map((unitPrice) => ({ unitPrice })) },
      error: '',
      money,
    });
  assert.match(note([10000, 20000, 30000], 60000), /the same as before\.$/);
  assert.match(note([15000, 20000, 30000], 65000), /1 price changed.*now ₦650 \(it was ₦600\)/);
  // Two changes that cancel out.
  assert.match(note([15000, 15000, 30000], 60000), /2 prices changed.*total is still ₦600/);
  // Same prices, but an item was removed here.
  const fewer = copyPriceNote({
    quote,
    origins,
    items: items.slice(1),
    priced: { total: 50000, lines: [{ unitPrice: 20000 }, { unitPrice: 30000 }] },
    error: '',
    money,
  });
  assert.match(fewer, /same as before\. The total is now ₦500 \(it was ₦600\)/);
});
