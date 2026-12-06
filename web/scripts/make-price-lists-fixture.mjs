// Run: node scripts/make-price-lists-fixture.mjs
// Builds supabase/tests/price_lists.sql from the pricing_templates.sql setup and the app's own code:
// price lists such as Wholesale (plans/wholesale-prices.md).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
import { fixture, id, actor, bookTemplate } from '../tests/pricing-fixture.mjs';
import { applyCheckout, prepareCheckout } from '../src/checkout.mjs';
import { applyFieldEvent, calledAsEvent, displayEvent } from '../src/item-fields.mjs';
import { setPriceLists } from '../src/price-lists.mjs';
import { validatePricingSettings } from '../src/pricing-templates.mjs';
import { applyServiceEvent } from '../src/services.mjs';

const src = readFileSync(here('../supabase/tests/pricing_templates.sql'), 'utf8').split('\n');
const base = fixture();
// Wholesale on; the book template has its own wholesale profit rate.
const book = {
  ...bookTemplate(),
  pricing: { ...bookTemplate().pricing, listRates: { wholesale: { rate: 15, floor: 10 } } },
};
const pricing = validatePricingSettings({ enabled: true, templates: [book] });
const settings = {
  ...base.settings,
  pricing,
  features: { 'Price lists': true },
  priceLists: {
    lists: [{ id: 'wholesale', name: 'Wholesale', archived: false }],
    switchRank: 2,
    belowMinimum: 'retail',
  },
};
setPriceLists(settings, 5);
let ledger = { ...base.ledger, pricing };
// A flyer: ₦100 each retail; wholesale ₦70 from 100, ₦60 from 500.
const flyerCreated = {
  id: 'b0000000-0000-4000-8000-000000000050',
  kind: 'service.created',
  data: {
    id: id(50),
    description: 'Flyers',
    materialId: null,
    price: 10000,
    private: false,
    modifiedBy: actor.id,
    modifiedByLabel: actor.label,
    modifiedAt: '2026-10-13T08:00:00Z',
  },
};
ledger = applyServiceEvent(ledger, flyerCreated);
const flyer = () => ledger.services.find((s) => s.id === id(50));
const lists = displayEvent(
  flyer(),
  {
    icon: '',
    category: '',
    tags: [],
    minQuantity: 0,
    listPrices: { wholesale: { price: 7000, min: 100, tiers: [{ from: 500, price: 6000 }] } },
  },
  actor,
  '2026-10-13T08:01:00Z',
);
ledger = applyFieldEvent(ledger, lists);
// The book customer buys wholesale; a second customer buys at retail.
const own = calledAsEvent(ledger.customers[0], '', actor, '2026-10-13T08:02:00Z', 'wholesale');
ledger = applyFieldEvent(ledger, own);
const retailCustomer = {
  id: 'af3efcb1-1ac6-4806-a89a-c6e7e7685699',
  kind: 'customer.created',
  data: {
    id: id(3000),
    name: 'Retail customer',
    phone: '08099990000',
    address: '',
    creditLimit: 0,
    modifiedBy: actor.id,
    modifiedByLabel: actor.label,
    modifiedAt: '2026-10-13T08:00:00Z',
  },
};
const cashier = { id: id(80), label: 'Cashier' };
const flyerLine = (n, quantity, priceList = 'wholesale') => ({
  id: id(n),
  serviceId: id(50),
  description: 'Flyers',
  quantity,
  source: 'In shop / USB',
  sourceNote: '',
  ...(priceList ? { priceList } : {}),
});
const input = (lines, customerId = id(2)) => ({
  customerId,
  lines,
  cashReceived: 0,
  useWallet: false,
  paidOn: '2026-10-13',
  method: 'Cash',
  reference: '',
});
let at = 0;
const stamp = () => `2026-10-13T09:${String(at++).padStart(2, '0')}:00Z`;
const sell = (who, lines, n, customerId) => {
  const event = prepareCheckout(ledger, input(lines, customerId), who, id(n), stamp());
  return event;
};
// 1. The book template on wholesale: its own rate.
const bookLine = {
  id: id(20),
  serviceId: id(9),
  description: 'Book order',
  quantity: 50,
  source: 'In shop / USB',
  sourceNote: '',
  priceList: 'wholesale',
  templateInputs: { sheets_per_book: 25, inner_paper: 1, cover_card: 1 },
  templateStockIds: { [id(3)]: id(30), [id(10)]: id(31), [id(4)]: id(32) },
};
const bookSale = sell(actor, [bookLine], 21);
const retailBook = prepareCheckout(
  base.ledger,
  input([{ ...bookLine, priceList: undefined }]),
  actor,
  id(21),
  '2026-10-13T08:00:00Z',
);
if (bookSale.data.jobs[0].amount >= retailBook.data.jobs[0].amount)
  throw Error('wholesale book should cost less');
ledger = applyCheckout(ledger, bookSale);
// 2. The cashier sells flyers on the customer's own list: 200 at ₦70; 600 at ₦60; 50 below the
// minimum at retail.
const cashierWholesale = sell(cashier, [flyerLine(101, 200), flyerLine(102, 600), flyerLine(103, 50)], 104);
const amounts = cashierWholesale.data.jobs.map((j) => j.amount);
if (amounts.join() !== '1400000,3600000,500000') throw Error(`unexpected flyer amounts ${amounts}`);
ledger = applyCheckout(ledger, cashierWholesale);
// 3. The same lines with the list taken off but the wholesale prices kept: refused.
const tampered = sell(cashier, [flyerLine(111, 200)], 112);
delete tampered.data.jobs[0].priceList;
// 4. The cashier choosing wholesale for the retail customer: refused.
const retailLedger = (() => {
  const l = structuredClone(ledger);
  l.customers.push({
    ...retailCustomer.data,
    archived: false,
    version: 1,
    createdBy: actor.id,
    createdByLabel: actor.label,
    createdAt: retailCustomer.data.modifiedAt,
    lastEventId: retailCustomer.id,
  });
  return l;
})();
const switched = prepareCheckout(
  retailLedger,
  input([flyerLine(121, 200)], id(3000)),
  cashier,
  id(122),
  stamp(),
);
// 5. The owner may: allowed.
const ownerSwitch = prepareCheckout(
  retailLedger,
  input([flyerLine(131, 200)], id(3000)),
  actor,
  id(132),
  stamp(),
);
// 6. Below the minimum when the business refuses it.
const blockedSale = sell(cashier, [flyerLine(141, 50)], 142);
// Price lists turned off later: a sale on a list is refused.
const listsOff = sell(cashier, [flyerLine(151, 200)], 150);
// The cashier setting a customer's list: refused.
const cashierList = calledAsEvent(
  { id: id(3000), version: 1 },
  '',
  cashier,
  '2026-10-13T10:00:00Z',
  'wholesale',
);

const q = (o) => `$json$${JSON.stringify(o)}$json$::jsonb`;
const head = src.slice(0, 13).join('\n');
const declare = src[13].replace(
  /^declare shop uuid; changed jsonb;/,
  'declare shop uuid; changed jsonb; refused text; l jsonb;',
);
const setup = src
  .slice(14, 40)
  .filter((x) => !/^-- Decimal|^for p in|^ if private\.tpl_text|^end loop;/.test(x))
  .join('\n');
const expectRefused = (
  what,
  event,
  like,
  as = cashier.id,
) => `perform set_config('request.jwt.claim.sub','${as}',true);
refused:='';
begin perform test.checkout(shop,${q(event)}); exception when others then refused:=sqlerrm; end;
if refused not like '${like}%' then raise exception '${what}: %',refused;end if;`;
const out = `-- Rollback-only fixture. Price lists (plans/wholesale-prices.md): an item's wholesale price, ranges and
-- minimum; a customer's list; a cashier selling on the customer's own list (below the minimum at
-- retail); wholesale prices without the list refused; a cashier switching a retail customer to
-- wholesale refused, the owner allowed; below the minimum refused when the business says so; a
-- template's wholesale profit rate; the business copy carrying it all. Generated with the app's own
-- code (scripts/make-price-lists-fixture.mjs; setup copied from pricing_templates.sql).
${head}
${declare}
${setup}
perform public.save_business_settings(shop,coalesce((select version from public.business_settings where shop_id=shop),0),${q(settings)});
insert into auth.users(id,email,raw_user_meta_data,created_at) values('${cashier.id}','price-lists-cashier@example.invalid','{}',now());
insert into public.shop_members(shop_id,user_id,role,rank,access_level,name,username) values(shop,'${cashier.id}','cashier',1,1,'Cashier','lists-cashier');
perform public.apply_service_event(shop,${q(flyerCreated)});
-- Bad list prices: refused.
refused:='';
begin perform public.apply_service_display_event(shop,${q({ ...lists, id: 'd0000000-0000-4000-8000-000000000001', data: { ...lists.data, listPrices: { wholesale: { price: -1 } } } })}); exception when others then refused:=sqlerrm; end;
if refused not like 'Check the price list prices%' then raise exception 'Bad list price: %',refused;end if;
perform public.apply_service_display_event(shop,${q(lists)});
if (select list_prices->'wholesale'->>'price' from public.services where shop_id=shop and id='${id(50)}')<>'7000' then raise exception 'List price not saved';end if;
perform public.apply_customer_called_as_event(shop,${q(own)});
if (select price_list from public.customers where shop_id=shop and id='${id(2)}')<>'wholesale' then raise exception 'Customer list not saved';end if;
perform public.apply_customer_event(shop,${q(retailCustomer)});
-- The business copy carries them.
l:=public.get_ledger(shop);
if (select x->'listPrices'->'wholesale'->>'min' from jsonb_array_elements(l->'services') x where x->>'id'='${id(50)}')<>'100' then raise exception 'Download lacks list prices';end if;
if (select x->>'priceList' from jsonb_array_elements(l->'customers') x where x->>'id'='${id(2)}')<>'wholesale' then raise exception 'Download lacks the customer list';end if;
execute 'set local role authenticated';
-- 1. The book on wholesale, at its wholesale rate.
perform test.checkout(shop,${q(bookSale)});
if (select amount from public.jobs where shop_id=shop and id='${id(20)}')<>${bookSale.data.jobs[0].amount} then raise exception 'Wholesale book differs from the app: %',(select amount from public.jobs where shop_id=shop and id='${id(20)}');end if;
if (select metadata->>'priceList' from public.jobs where shop_id=shop and id='${id(20)}')<>'wholesale' then raise exception 'Job lacks its list';end if;
-- 2. The cashier on the customer's own list.
perform set_config('request.jwt.claim.sub','${cashier.id}',true);
perform test.checkout(shop,${q(cashierWholesale)});
if (select string_agg(amount::text,',' order by amount desc) from public.jobs where shop_id=shop and id in ('${id(101)}','${id(102)}','${id(103)}'))<>'3600000,1400000,500000' then raise exception 'Flyer amounts differ from the app';end if;
-- 3. Wholesale prices without the list.
${expectRefused('Tampered list', tampered, 'Service or price changed')}
-- 4. A cashier switching a retail customer to wholesale.
${expectRefused('Cashier switch', switched, 'Your role cannot change the price list')}
-- The cashier setting a customer's list.
refused:='';
begin perform public.apply_customer_called_as_event(shop,${q(cashierList)}); exception when others then refused:=sqlerrm; end;
if refused not like 'Your role cannot change a customer''s price list%' then raise exception 'Cashier customer list: %',refused;end if;
-- 5. The owner may.
perform set_config('request.jwt.claim.sub','${actor.id}',true);
perform test.checkout(shop,${q(ownerSwitch)});
-- 6. Below the minimum, when the business refuses it.
execute 'reset role';
update public.business_settings b set settings=jsonb_set(b.settings,'{priceLists,belowMinimum}','"block"') where b.shop_id=shop;
execute 'set local role authenticated';
${expectRefused('Below minimum', blockedSale, 'The Wholesale price for Flyers starts at 100')}
-- Price lists off: a sale on a list is refused.
execute 'reset role';
update public.business_settings b set settings=b.settings #- '{features,Price lists}' where b.shop_id=shop;
execute 'set local role authenticated';
${expectRefused('Lists off', listsOff, 'Price lists are turned off')}
raise notice 'Price lists passed';
end $test$;
rollback;
`;
writeFileSync(here('../supabase/tests/price_lists.sql'), out);
console.log('ok', bookSale.data.jobs[0].amount, retailBook.data.jobs[0].amount, amounts.join());
