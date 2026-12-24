// Run: node scripts/make-replay-access-fixture.mjs
// Builds supabase/tests/replay_access.sql (issue #320, section 2) from the pricing_templates.sql setup
// and the app's own code: a cashier's paid sale that takes stock, then the cashier's access lowered,
// archived and removed while their device still holds the sale (its reply lost) and a second sale.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
import { fixture, id } from '../tests/pricing-fixture.mjs';
import { applyCheckout, prepareCheckout } from '../src/checkout.mjs';

const src = readFileSync(here('../supabase/tests/pricing_templates.sql'), 'utf8').split('\n');
const base = fixture();
const cashier = { id: id(80), label: 'Cashier' };
// The cashier's sale: the book order, paid in cash, taking paper and card from stock.
const first = prepareCheckout(base.ledger, base.input, cashier, id(21), '2026-10-13T08:00:00Z');
// A second sale made on the same device before it could sync.
const after = applyCheckout(base.ledger, first);
const second = prepareCheckout(
  after,
  { ...base.input, lines: [{ ...base.line, id: id(40), quantity: 10 }] },
  cashier,
  id(41),
  '2026-10-13T08:05:00Z',
);

const q = (o) => `$json$${JSON.stringify(o)}$json$::jsonb`;
const head = src.slice(0, 13).join('\n');
const declare = src[13].replace(
  /^declare shop uuid; changed jsonb;/,
  'declare shop uuid; changed jsonb; refused text; sent jsonb; before text; paid numeric; stock numeric;',
);
const setup = src
  .slice(14, 40)
  .filter((x) => !/^-- Decimal|^for p in|^ if private\.tpl_text|^end loop;/.test(x))
  .join('\n');
const as = (who) =>
  `perform set_config('request.jwt.claim.sub','${who}',true);\nperform set_config('request.jwt.claims',json_build_object('sub','${who}','role','authenticated')::text,true);`;
const refusedLike = (what, call, like) => `refused:='';
begin ${call}; exception when others then refused:=sqlerrm; end;
if refused = '' or refused not like '${like}%' then raise exception '${what}: %',coalesce(nullif(refused,''),'accepted');end if;`;
const resend = `public.apply_checkout_event(shop,sent)`;
const unchanged = (what) =>
  `if test.replay_print(shop) is distinct from before then raise exception '${what}: the records changed';end if;`;
const out = `-- Rollback-only fixture (issue #320, section 2): work held on a device whose access changes. A cashier's
-- paid sale reaches the server but the reply is lost, so the device sends it again later; meanwhile
-- the cashier is lowered to no access, then archived, then removed. The sale sent again is accepted
-- and changes nothing (the money and the stock count once); a second sale the device holds is refused
-- each time and changes nothing. Someone else sending the same operation, or the cashier sending it
-- changed, is refused. Generated with the app's own code (scripts/make-replay-access-fixture.mjs).
${head}
${declare}
${setup}
perform public.save_business_settings(shop,coalesce((select version from public.business_settings where shop_id=shop),0),${q(base.settings)});
insert into auth.users(id,email,raw_user_meta_data,created_at) values('${cashier.id}','replay-cashier@example.invalid','{}',now());
insert into public.shop_members(shop_id,user_id,role,rank,access_level,name,username) values(shop,'${cashier.id}','cashier',1,1,'Cashier','replay-cashier');
execute 'set local role authenticated';
${as(cashier.id)}
perform test.checkout(shop,${q(first)});
execute 'reset role';
sent:=(select payload from public.ledger_events where shop_id=shop and id='${first.id}');
paid:=(select coalesce(sum(amount),0) from public.payments where shop_id=shop);
stock:=(select count(*) from public.material_stock_changes where shop_id=shop and checkout_id is not null);
-- 1. Access lowered to nothing: the sale sent again is accepted; the second sale is refused.
update public.shop_members set access_level=0 where shop_id=shop and user_id='${cashier.id}';
before:=test.replay_print(shop);
execute 'set local role authenticated';
${as(cashier.id)}
perform ${resend};
${refusedLike('Second sale with no access', `perform test.checkout(shop,${q(second)})`, '')}
execute 'reset role';
${unchanged('No access')}
-- 2. Archived.
update public.shop_members set access_level=1, archived=true where shop_id=shop and user_id='${cashier.id}';
before:=test.replay_print(shop);
execute 'set local role authenticated';
${as(cashier.id)}
perform ${resend};
${refusedLike('Second sale when archived', `perform test.checkout(shop,${q(second)})`, '')}
execute 'reset role';
${unchanged('Archived')}
-- 3. Removed from the business.
delete from public.shop_members where shop_id=shop and user_id='${cashier.id}';
before:=test.replay_print(shop);
execute 'set local role authenticated';
${as(cashier.id)}
perform ${resend};
${refusedLike('Second sale when removed', `perform test.checkout(shop,${q(second)})`, 'Business access denied')}
-- 4. The same operation sent by someone else, or changed by the cashier: refused.
${as(id(1))}
${refusedLike('Someone else sending it', `perform ${resend}`, '')}
${as(cashier.id)}
${refusedLike('Changed and sent again', `perform public.apply_checkout_event(shop,jsonb_set(sent,'{data,reference}','"changed"'))`, '')}
execute 'reset role';
${unchanged('Removed')}
if (select coalesce(sum(amount),0) from public.payments where shop_id=shop)<>paid or (select count(*) from public.material_stock_changes where shop_id=shop and checkout_id is not null)<>stock
  then raise exception 'Money or stock counted twice';end if;
if paid<=0 or stock<=0 then raise exception 'The sale took no payment or no stock';end if;
raise notice 'Replay after access changes passed';
end $test$;
rollback;
`;
writeFileSync(here('../supabase/tests/replay_access.sql'), out);
console.log('ok', first.data.jobs.length, second.data.jobs.length);
