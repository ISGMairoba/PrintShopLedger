-- Costs and profit stay off the devices of people who may not see them: every way in, each rank and
-- each permission. Every cost here has 8765 in it, so one that gets out is seen wherever it is.
begin;
create temp table people (name text, id uuid) on commit drop;
grant select on people to authenticated;
-- As the app asks: the API role, the person's sign-in, their branch, and a version that knows hidden costs.
create function pg_temp.ask(who text, branch text, q text, extra jsonb default '{"x-psl-costs":"1"}') returns jsonb language plpgsql as $f$
declare out jsonb;
begin
  perform set_config('request.jwt.claim.sub', (select id::text from people where name = who), true);
  perform set_config('request.headers', (jsonb_build_object('x-psl-branch', branch) || extra)::text, true);
  perform set_config('psl.branch', '', true); perform set_config('psl.price_branch', '', true); perform set_config('psl.ledger', '', true);
  set local role authenticated;
  execute 'select to_jsonb((' || q || '))' into out;
  reset role;
  return out;
exception when others then reset role; raise;
end $f$;
-- A reply as text, without ids and times: a random one could have 8765 in it too.
create function pg_temp.seen(j jsonb) returns text language sql immutable as $f$
  select regexp_replace(j::text, '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d{4}-\d\d-\d\d[T ][\d:.+]+', 'x', 'g')
$f$;
do $test$
declare owner uuid := gen_random_uuid(); shop uuid; r text; b text; way text; got jsonb; txt text; kind text; since text; want boolean;
  svc uuid := gen_random_uuid(); used uuid := gen_random_uuid(); mat uuid := gen_random_uuid(); cust uuid := gen_random_uuid();
  job uuid := gen_random_uuid(); acc uuid := gen_random_uuid(); q uuid := gen_random_uuid(); exp uuid := gen_random_uuid(); snap jsonb; t timestamptz := now(); ways jsonb; n integer := 0; fn record;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Filtered');
  insert into people values ('general_manager', owner);
  foreach r in array array['cashier', 'admin', 'manager', 'everywhere'] loop
    insert into people values (r, gen_random_uuid());
    perform test.add_member(shop, (select id from people where name = r), case when r = 'everywhere' then 'admin' else r end);
  end loop;
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings) values (shop, owner, jsonb_build_object(
    'pricing', '{"enabled":true,"auditRanks":[3],"templates":[{"id":"c0000000-0000-4000-8000-000000000001","archived":false,"variables":[],"computed":[],
       "expenses":[{"key":"e","expression":{"op":"name","args":["used"]}}]}]}'::jsonb,
    'pageAccess', '{"1":["Jobs"],"2":["Jobs"],"3":["Jobs"]}'::jsonb,
    'branches', '[{"id":"main","name":"Main"},{"id":"b-zoo0001","name":"Zoo"}]'::jsonb,
    'branchAccess', (select jsonb_object_agg(id, case when name = 'everywhere' then '["*"]'::jsonb else '["main","b-zoo0001"]' end) from people)))
    on conflict (shop_id) do update set settings = excluded.settings;
  insert into public.materials(id, shop_id, name, measurement_unit, available, cost_price, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    values (mat, shop, 'Card', 'pcs', 5, 87650, owner, '', owner, '', gen_random_uuid());
  insert into public.services(id, shop_id, description, material_id, price, costing, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    values (svc, shop, 'Flyer', mat, 5000, '{"key":"flyer","amount":87651,"per":1}', owner, '', owner, '', gen_random_uuid()),
           (used, shop, 'Plate', null, 5000, '{"key":"used","amount":4321,"per":1}', owner, '', owner, '', gen_random_uuid());
  insert into public.customers(id, shop_id, name, created_at) values (cust, shop, 'Ada', t);
  snap := '{"template":{"name":"Card","variables":[]},"inputs":{"quantity":5},"outputs":[],"stock":[],"expenses":[{"key":"e","amount":"87652"}],
    "price":{"cost":"87653","raw":"87653.5","amount":900,"minimum":800},"references":[{"serviceId":"s","key":"k","name":"Plate","amount":87654,"per":1,"rate":"87654"},{"serviceId":"s","key":"k_price","kind":"price","amount":500,"rate":"5"}]}';
  insert into public.jobs(id, shop_id, customer_id, service, description, amount, created_at, metadata) values
    (job, shop, cust, 'Flyer', 'Flyers', 900, t, jsonb_build_object('templateSnapshot', snap, 'costRates', '{"service":87655,"materials":{}}'::jsonb)),
    (gen_random_uuid(), shop, cust, 'Plain', 'Plain', 900, t, '{"costRates":{"service":87655,"materials":{}}}');
  insert into public.checkout_records(shop_id, id, customer_id, data, created_at) values (shop, gen_random_uuid(), cust,
    jsonb_build_object('id', gen_random_uuid(), 'jobs', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'templateSnapshot', snap, 'costRates', '{"service":87655}'::jsonb))), t);
  insert into public.quotations(id, shop_id, data) values (q, shop, jsonb_build_object('id', q, 'status', 'open', 'lines', jsonb_build_array(jsonb_build_object('id', 'l', 'templateSnapshot', snap))));
  insert into public.sale_adjustments(shop_id, id, actor_id, data, created_at) values (shop, gen_random_uuid(), owner,
    jsonb_build_object('id', gen_random_uuid(), 'action', 'sale.corrected', 'before', jsonb_build_object('templateSnapshot', snap), 'after', jsonb_build_object('costRates', '{"service":87655}'::jsonb)), t);
  insert into public.material_stock_changes(id, shop_id, material_id, action, after_available, actor_id, actor_label, created_at, after_values, unit_cost)
    values (gen_random_uuid(), shop, mat, 'material.stock_added', 5, owner, '', t, '{"available":5,"cost":{"supplierPrice":87656}}', 87657);
  insert into private.stock_values(shop_id, location, material_id, quantity, value, average) values (shop, 'main', mat, 5, 87658, 87658), (shop, 'b-zoo0001', mat, 5, 87658, 87658);
  insert into private.late_costs(shop_id, expense_id, restock_id, material_id, location, amount) select shop, gen_random_uuid(), gen_random_uuid(), mat, l, 87659 from unnest(array['main', 'b-zoo0001']) l;
  insert into public.stock_records(shop_id, collection, id, data) values (shop, 'stockCounts', gen_random_uuid(), jsonb_build_object('lines', '[{"counted":5,"unitCost":87650,"value":87650}]'::jsonb));
  insert into public.expenses(id, shop_id, data) values (exp, shop, jsonb_build_object('id', exp, 'incurredOn', '2026-12-01', 'amount', 1200, 'materials', '[{"materialId":"m","quantity":2,"amount":87650}]'::jsonb));
  insert into public.expense_changes(id, shop_id, expense_id, data) values (gen_random_uuid(), shop, exp, jsonb_build_object('expenseId', exp, 'before', null, 'after', '{"amount":1200,"payeeId":null,"materials":[{"materialId":"m","amount":87650}]}'::jsonb));
  insert into public.business_operations_records(shop_id, collection, id, data) values
    (shop, 'moneyAccounts', acc, jsonb_build_object('id', acc, 'name', 'Zoo till', 'branch', 'b-zoo0001')),
    (shop, 'operationHistory', gen_random_uuid(), jsonb_build_object('recordId', acc, 'note', 'ZOO-ONLY'));
  update public.jobs set sync_xid = pg_current_xact_id() where shop_id = shop;
  set local session_replication_role = origin;
  since := pg_current_xact_id()::text;
  ways := jsonb_build_object('get_ledger', format('public.get_ledger(%L)', shop), 'whole', format('public.get_ledger_changes(%L)', shop),
    'slim', format('public.get_ledger_changes(%L, null, true)', shop), 'changes', format('public.get_ledger_changes(%L, %L)', shop, since));

  -- Another branch's money accounts are not in the change history, by either download.
  foreach way in array array['get_ledger', 'whole'] loop
    if pg_temp.ask('cashier', 'main', ways->>way)::text like '%ZOO-ONLY%' then raise exception '%: another branch''s account history', way; end if;
    if pg_temp.ask('cashier', 'b-zoo0001', ways->>way)::text not like '%ZOO-ONLY%' then raise exception '%: this branch''s account history is missing', way; end if;
  end loop;

  -- Off: everyone receives what they did, and an older version still works.
  if pg_temp.seen(pg_temp.ask('cashier', 'main', ways->>'whole', '{}')) not like '%8765%' then raise exception 'Hidden although it is off'; end if;
  -- (These settings are cut short; settings_without_costs.sql checks how devices read them again.)
  if exists (select from pg_trigger where tgname = 'settings_on_hidden_costs') then alter table private.hidden_costs disable trigger settings_on_hidden_costs; end if;
  insert into private.hidden_costs(shop_id) values (shop);

  -- On, for a new business's permissions: each person at each branch, by every download and section.
  for r in select name from people loop
    want := r in ('manager', 'general_manager');
    foreach b in array array['main', 'b-zoo0001'] loop
      for way, txt in select * from jsonb_each_text(ways) loop
        got := pg_temp.ask(r, b, txt);
        if (pg_temp.seen(got) like '%8765%') <> want then
          raise exception '% at % by %: costs %', r, b, way, case when want then 'missing' else 'given: ' || substring(pg_temp.seen(got) from '.{60}8765.{20}') end;
        end if;
        if (coalesce(got->'ledger', got)->'services')::text not like '%5000%' then raise exception '% by %: prices are missing', r, way; end if;
        n := n + 1;
      end loop;
      foreach kind in array array['core', 'jobs', 'payments', 'checkouts', 'materialHistory'] loop
        foreach way in array array['', 'start'] loop
          continue when kind = 'core' and way = 'start';
          got := pg_temp.ask(r, b, ways->>'slim', jsonb_build_object('x-psl-costs', '1', 'x-psl-part', kind) || case when way = 'start' then '{"x-psl-page":"start"}'::jsonb else '{}' end);
          if not want and pg_temp.seen(got) like '%8765%' then raise exception '% at %: section % % gives costs', r, b, kind, way; end if;
          if want and b = 'main' and kind in ('core', 'jobs', 'checkouts', 'materialHistory') and pg_temp.seen(got) not like '%8765%' then raise exception '%: section % lost its costs', r, kind; end if;
          n := n + 1;
        end loop;
      end loop;
    end loop;
  end loop;

  -- What work needs is still there: the template's own cost, prices, quantities and the lowest price.
  got := pg_temp.ask('cashier', 'main', ways->>'whole')->'ledger';
  if got->'moneyHidden' is distinct from '{"costs":true,"profit":true}' or got->'templateCosts' is distinct from jsonb_build_array(jsonb_build_object('id', used, 'costing', '{"key":"used","amount":4321,"per":1}'::jsonb))
     then raise exception 'Template costs: %', got->'templateCosts'; end if;
  select x into got from jsonb_array_elements(got->'jobs') x where x->>'id' = job::text;
  if got#>'{templateSnapshot,price}' is distinct from '{"amount":900,"minimum":800}' or got#>>'{templateSnapshot,inputs,quantity}' <> '5' or got#>>'{templateSnapshot,references,0,serviceId}' <> 's'
     or got#>>'{templateSnapshot,references,1,amount}' <> '500' then raise exception 'Order detail lost: %', got; end if;

  if pg_temp.ask('cashier', 'main', ways->>'whole')#>>'{ledger,expenses,0,amount}' <> '1200' then raise exception 'An expense lost its total'; end if;
  if pg_temp.ask('cashier', 'main', ways->>'whole')#>'{ledger,expenseHistory,0}' @> '{"before":null,"after":{"payeeId":null,"amount":1200}}' is not true then raise exception 'An expense''s history changed shape'; end if;
  -- Someone who can open Expenses keeps their prices, so an edit never sends them back without.
  set local session_replication_role = replica;
  update public.business_settings set settings = settings || '{"pageAccess":{"1":["Expenses"]}}' where shop_id = shop;
  got := pg_temp.ask('cashier', 'main', ways->>'whole')->'ledger';
  if pg_temp.seen((got->'expenses')) not like '%87650%' or pg_temp.seen((got->'materials')) like '%8765%' then raise exception 'Expenses page'; end if;

  -- Each permission on its own.
  update public.business_settings set settings = jsonb_set(settings, '{pricing}', (settings->'pricing') || '{"auditRanks":[2,3],"profitRanks":[3]}') where shop_id = shop;
  got := pg_temp.ask('admin', 'main', ways->>'whole')->'ledger';
  if pg_temp.seen((got->'services')) not like '%87651%' or pg_temp.seen((got->'jobs')) like '%8765%' or pg_temp.seen((got->'quotations')) like '%8765%' then raise exception 'Costs without profit'; end if;
  update public.business_settings set settings = jsonb_set(settings, '{pricing}', (settings->'pricing') || '{"auditRanks":[3],"profitRanks":[2,3]}') where shop_id = shop;
  got := pg_temp.ask('admin', 'main', ways->>'whole')->'ledger';
  if pg_temp.seen((got->'services')) like '%87651%' or pg_temp.seen((got->'materials')) like '%8765%' or pg_temp.seen((got->'stockCounts')) like '%8765%' or pg_temp.seen((got->'jobs')) not like '%87655%' then raise exception 'Profit without costs'; end if;
  set local session_replication_role = origin;

  -- An older version of the app is asked to update; it is not given costs, and not told there are none.
  begin
    perform pg_temp.ask('cashier', 'main', ways->>'whole', '{}');
    raise exception 'An older version was answered';
  exception when others then if sqlerrm not like 'Update PrintShopLedger%' then raise; end if; end;
  perform pg_temp.ask('manager', 'main', ways->>'whole', '{}');

  -- Every older download refuses a direct call, and the list and helpers can't be reached.
  for fn in select p.oid::regprocedure f from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
             where ns.nspname = 'public' and p.proname ~ '^get_ledger' and p.proname not in ('get_ledger', 'get_ledger_changes') loop
    if has_function_privilege('authenticated', fn.f, 'execute') or has_function_privilege('anon', fn.f, 'execute') then raise exception '% can still be called', fn.f; end if;
  end loop;
  if has_table_privilege('authenticated', 'private.hidden_costs', 'select') or has_function_privilege('authenticated', 'private.template_costs(uuid)', 'execute') then raise exception 'Helpers are open'; end if;
  -- Turning it on or off refreshes every device.
  delete from private.ledger_resets where shop_id = shop;
  delete from private.hidden_costs where shop_id = shop;
  if not (pg_temp.ask('cashier', 'main', ways->>'changes')->>'full')::boolean then raise exception 'Turning it off did not refresh devices'; end if;
  raise notice 'Filtered downloads: % checked', n;
end $test$;
rollback;
