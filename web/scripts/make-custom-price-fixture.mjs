// Run: node scripts/make-custom-price-fixture.mjs
// Builds supabase/tests/custom_price.sql from the pricing_templates.sql setup and the app's own code:
// Custom (build a price), a one-time template for one job (plans/custom-service.md).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
import { fixture, id, actor, bookTemplate } from '../tests/pricing-fixture.mjs';
import { applyCheckout, prepareCheckout } from '../src/checkout.mjs';
import { prepareQuotation } from '../src/quotations.mjs';
import { customTemplateFrom } from '../src/pricing-templates.mjs';
const src = readFileSync(here('../supabase/tests/pricing_templates.sql'), 'utf8').split('\n');
const { ledger, settings } = fixture();
// A copy of the book template with more margin and its own name: for this job only.
const custom = {
  ...customTemplateFrom(bookTemplate()),
  id: id(70),
  name: 'Books with gold foil',
  pricing: { ...bookTemplate().pricing, rate: 60 },
};
const line = (n, stock) => ({
  id: id(n),
  serviceId: custom.id,
  customTemplate: custom,
  description: 'Books with gold foil',
  quantity: 50,
  source: 'In shop / USB',
  sourceNote: '',
  templateInputs: { sheets_per_book: 25, inner_paper: 1, cover_card: 1 },
  templateStockIds: { [id(3)]: id(stock), [id(10)]: id(stock + 1), [id(4)]: id(stock + 2) },
});
const input = (l, cash = 0) => ({
  customerId: id(2),
  lines: [l],
  cashReceived: cash,
  useWallet: false,
  paidOn: '2026-10-13',
  method: 'Cash',
  reference: '',
});
const sale = prepareCheckout(ledger, input(line(71, 72)), actor, id(75), '2026-10-13T08:00:00Z');
const after = applyCheckout(ledger, sale);
const job = after.jobs.find((j) => j.id === id(71));
// A cashier building one: refused.
const cashier = { id: id(80), label: 'Cashier' };
const cashierSale = prepareCheckout(after, input(line(81, 82)), cashier, id(85), '2026-10-13T09:00:00Z');
// The same custom price kept in a quotation (saved by the developer): a cashier may sell it.
const quote = prepareQuotation(
  after,
  { customerId: id(2), lines: [{ ...line(90, 92) }], validUntil: '2026-11-01', note: '' },
  actor,
  null,
  '2026-10-13T10:00:00Z',
);
const fromQuote = prepareCheckout(
  after,
  {
    ...input({
      ...line(91, 95),
      customTemplate: undefined,
      templateSnapshot: quote.data.lines[0].templateSnapshot,
    }),
    quotationId: quote.data.id,
  },
  cashier,
  id(98),
  '2026-10-13T11:00:00Z',
);
const q = (o) => `$json$${JSON.stringify(o)}$json$::jsonb`;
const head = src.slice(0, 13).join('\n');
const declare = src[13].replace(
  /^declare shop uuid; changed jsonb;/,
  'declare shop uuid; changed jsonb; refused text;',
);
const setup = src
  .slice(14, 40)
  .filter((x) => !/^-- Decimal|^for p in|^ if private\.tpl_text|^end loop;/.test(x))
  .join('\n');
// The same price with the copy's rate lowered: the server's own working-out must refuse it.
const tampered = prepareCheckout(after, input(line(77, 100)), actor, id(76), '2026-10-13T08:30:00Z');
tampered.data.jobs[0].templateSnapshot.template.pricing.rate = 25;
const out = `-- Rollback-only fixture. Custom (build a price): a one-time template for one job, priced by the
-- server from the job's own copy; a copy with a changed rate but the old price refused; a cashier
-- building one refused; a cashier selling one kept in a quotation allowed. Generated with the app's
-- own code (scripts/make-custom-price-fixture.mjs; setup copied from pricing_templates.sql).
${head}
${declare}
${setup}
perform public.save_business_settings(shop,coalesce((select version from public.business_settings where shop_id=shop),0),${q(settings)});
insert into auth.users(id,email,raw_user_meta_data,created_at) values('${cashier.id}','custom-price-cashier@example.invalid','{}',now());
insert into public.shop_members(shop_id,user_id,role,rank,access_level,name,username) values(shop,'${cashier.id}','cashier',1,1,'Cashier','custom-cashier');
execute 'set local role authenticated';
perform test.checkout(shop,${q(sale)});
if (select amount from public.jobs where shop_id=shop and id='${job.id}')<>${job.amount} then raise exception 'Amount differs from the app: %',(select amount from public.jobs where shop_id=shop and id='${job.id}');end if;
if (select metadata->'templateSnapshot'->'template'->>'name' from public.jobs where shop_id=shop and id='${job.id}')<>'Books with gold foil' then raise exception 'Custom template not kept';end if;
if (select metadata->'templateSnapshot'->'template'->'custom' from public.jobs where shop_id=shop and id='${job.id}')<>'true' then raise exception 'Not marked custom';end if;
if (select available from public.materials where shop_id=shop and id='${id(3)}')<>${after.materials.find((m) => m.id === id(3)).available} then raise exception 'Stock differs from the app';end if;
-- A copy whose rate changed but whose price did not: refused (the server works the price out).
refused:='';
begin perform test.checkout(shop,${q(tampered)}); exception when others then refused:=sqlerrm; end;
if refused not like 'Template price, costs, inputs or stock count changed%' then raise exception 'Tampered price: %',refused;end if;
-- A cashier building one: refused.
perform set_config('request.jwt.claim.sub','${cashier.id}',true);
refused:='';
begin perform test.checkout(shop,${q(cashierSale)}); exception when others then refused:=sqlerrm; end;
if refused not like 'Your role cannot build a custom price%' then raise exception 'Cashier custom: %',refused;end if;
-- Kept in a quotation by the developer: the cashier may sell it.
perform set_config('request.jwt.claim.sub','${actor.id}',true);
perform public.apply_quotation_event(shop,${q(quote)});
perform set_config('request.jwt.claim.sub','${cashier.id}',true);
perform test.checkout(shop,${q(fromQuote)});
if not exists(select 1 from public.jobs where shop_id=shop and id='${id(91)}') then raise exception 'Quotation order not saved';end if;
raise notice 'Custom price passed';
end $test$;
rollback;
`;
writeFileSync(here('../supabase/tests/custom_price.sql'), out);
console.log('ok', job.amount, fromQuote.data.jobs[0].amount);
