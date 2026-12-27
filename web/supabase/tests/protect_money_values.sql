-- Nobody overwrites a cost or price they may not change, whatever their device sends.
begin;
create function pg_temp.fails(q text, pattern text) returns void language plpgsql as $f$
begin
  execute q;
  raise exception 'Accepted: %', q;
exception when others then if sqlerrm not like pattern then raise exception '% (from %)', sqlerrm, left(q, 200); end if;
end $f$;
do $test$
declare owner uuid := gen_random_uuid(); person uuid := gen_random_uuid(); shop uuid; svc uuid := gen_random_uuid();
  mat uuid := gen_random_uuid(); item jsonb; stock jsonb; s public.services; m public.materials; before_s jsonb; before_m jsonb; r text; c jsonb;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Protected money');
  perform test.add_member(shop, person, 'admin');
  set local session_replication_role = replica;
  insert into public.materials(id, shop_id, name, measurement_unit, available, cost_price, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    values (mat, shop, 'Card', 'pcs', 100, 1250.5, owner, 'Owner', owner, 'Owner', gen_random_uuid());
  insert into public.services(id, shop_id, description, material_id, price, costing, pack_prices, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    values (svc, shop, 'Flyer', mat, 5000, '{"key":"flyer","amount":700,"per":2,"basis":"own"}', '[{"quantity":10,"price":45000}]', owner, 'Owner', owner, 'Owner', gen_random_uuid());
  set local session_replication_role = origin;
  item := jsonb_build_object('id', svc, 'description', 'Flyer A5', 'materialId', mat, 'price', 5000,
    'packPrices', '[{"price":45000,"quantity":10}]'::jsonb, 'modifiedBy', person);
  stock := jsonb_build_object('id', mat, 'name', 'Card 300g', 'measurementUnit', 'pcs', 'available', 100, 'requireSize', false, 'modifiedBy', person);

  -- 1. An Admin with neither permission. No cost, an empty one, or the same one: the stored cost stays.
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings) values (shop, owner, '{}') on conflict do nothing;
  update public.business_settings set settings = settings ||
    '{"pricing":{"enabled":true,"templates":[],"auditRanks":[3],"costEditRanks":[3],"priceEditRanks":[3]}}' where shop_id = shop;
  set local session_replication_role = origin;
  perform set_config('request.jwt.claim.sub', person::text, true);
  foreach c in array array['{}', '{"costing":null}', '{"costing":{"key":"flyer"}}', '{"costing":{"key":"flyer","amount":700,"per":2,"basis":"own"}}']::jsonb[] loop
    select * into s from public.services where id = svc;
    perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
      'data', item || c || jsonb_build_object('baseVersion', s.version)));
    select * into s from public.services where id = svc;
    if s.costing->'amount' is distinct from '700' or s.costing->'per' is distinct from '2' or s.costing->>'basis' is distinct from 'own'
       or s.price <> 5000 or s.description <> 'Flyer A5' then raise exception 'Cost lost with %: %', c, s.costing; end if;
  end loop;
  -- The formula name can change without touching the cost.
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
    'data', item || jsonb_build_object('baseVersion', s.version, 'costing', '{"key":"flyer_a5"}'::jsonb)));
  select * into s from public.services where id = svc;
  if s.costing is distinct from '{"key":"flyer_a5","amount":700,"per":2,"basis":"own"}' then raise exception 'Name change: %', s.costing; end if;
  foreach c in array array['{}', '{"costPrice":null}', '{"costPrice":1250.5}']::jsonb[] loop
    select * into m from public.materials where id = mat;
    perform public.apply_material_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'material.updated',
      'data', stock || c || jsonb_build_object('baseVersion', m.version)));
    select * into m from public.materials where id = mat;
    if m.cost_price is distinct from 1250.5 or m.name <> 'Card 300g' then raise exception 'Material cost lost with %', c; end if;
  end loop;

  -- A different cost or price is refused, and nothing at all changes.
  select to_jsonb(x) into before_s from public.services x where id = svc;
  select to_jsonb(x) into before_m from public.materials x where id = mat;
  foreach c in array array['{"costing":{"amount":1,"per":2}}', '{"costing":{"amount":700,"per":3}}']::jsonb[] loop
    perform pg_temp.fails(format('select public.apply_service_event(%L, %L)', shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
      'data', item || c || jsonb_build_object('baseVersion', s.version))), 'You can''t change costs%');
  end loop;
  foreach c in array array['{"price":5001}', '{"packPrices":[]}', '{"packPrices":[],"priceTiers":[{"from":5,"price":4000}]}', '{"customPrice":true,"packPrices":[]}']::jsonb[] loop
    perform pg_temp.fails(format('select public.apply_service_event(%L, %L)', shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
      'data', item || c || jsonb_build_object('baseVersion', s.version))), 'You can''t change selling prices%');
  end loop;
  perform pg_temp.fails(format('select public.apply_service_event(%L, %L)', shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.created',
    'data', item || jsonb_build_object('id', gen_random_uuid(), 'description', 'New'))), 'You can''t change selling prices%');
  perform pg_temp.fails(format('select public.apply_service_event(%L, %L)', shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.created',
    'data', jsonb_build_object('id', gen_random_uuid(), 'description', 'New', 'materialId', null, 'price', 0, 'modifiedBy', person, 'costing', '{"amount":5,"per":1}'::jsonb))), 'You can''t change costs%');
  perform pg_temp.fails(format('select public.apply_service_display_event(%L, %L)', shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.display_set',
    'data', jsonb_build_object('id', svc, 'baseVersion', s.version, 'modifiedBy', person, 'listPrices', '{"wholesale":{"price":4000}}'::jsonb))), 'You can''t change selling prices%');
  perform pg_temp.fails(format('select public.apply_material_event(%L, %L)', shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'material.updated',
    'data', stock || jsonb_build_object('baseVersion', m.version, 'costPrice', 1))), 'You can''t change costs%');
  perform pg_temp.fails(format('select public.apply_material_event(%L, %L)', shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'material.created',
    'data', stock || jsonb_build_object('id', gen_random_uuid(), 'name', 'New', 'costPrice', 9))), 'You can''t change costs%');
  perform pg_temp.fails(format('select public.set_branch_price(%L, %L, 1)', shop, svc), 'You can''t change selling prices%');
  perform pg_temp.fails(format('select public.set_branch_list_prices(%L, %L, ''{}'')', shop, svc), 'You can''t change selling prices%');
  if before_s is distinct from (select to_jsonb(x) from public.services x where id = svc)
     or before_m is distinct from (select to_jsonb(x) from public.materials x where id = mat) then raise exception 'A refused change left something behind'; end if;
  -- The look of an item, adding stock and new materials without a cost are still theirs.
  perform public.apply_service_display_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.display_set',
    'data', jsonb_build_object('id', svc, 'baseVersion', s.version, 'modifiedBy', person, 'category', 'Paper', 'listPrices', '{}'::jsonb)));
  perform public.apply_material_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'material.stock_added',
    'data', jsonb_build_object('id', mat, 'baseVersion', m.version, 'quantity', 5, 'reason', '', 'modifiedBy', person)));
  perform public.apply_material_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'material.created',
    'data', stock || jsonb_build_object('id', gen_random_uuid(), 'name', 'New paper')));

  -- 2. Each permission on its own: prices only, then costs only.
  set local session_replication_role = replica;
  update public.business_settings set settings = jsonb_set(settings, '{pricing,priceEditRanks}', '[2]') where shop_id = shop;
  set local session_replication_role = origin;
  select * into s from public.services where id = svc;
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
    'data', item || jsonb_build_object('baseVersion', s.version, 'price', 6000)));
  select * into s from public.services where id = svc;
  if s.price <> 6000 or s.costing->'amount' is distinct from '700' then raise exception 'Prices only'; end if;
  set local session_replication_role = replica;
  update public.business_settings set settings = settings || '{"pricing":{"enabled":true,"templates":[],"auditRanks":[2],"priceEditRanks":[]}}' where shop_id = shop;
  set local session_replication_role = origin;
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
    'data', item || jsonb_build_object('baseVersion', s.version, 'price', 6000, 'costing', '{"key":"flyer_a5","amount":900,"per":1,"basis":"own"}'::jsonb)));
  select * into s from public.services where id = svc;
  if s.costing->'amount' is distinct from '900' then raise exception 'Costs only'; end if;
  perform pg_temp.fails(format('select public.apply_service_event(%L, %L)', shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
    'data', item || jsonb_build_object('baseVersion', s.version, 'price', 6001))), 'You can''t change selling prices%');
end $test$;
rollback;

-- Pricing templates: both permissions, for the business's and a branch's own.
begin;
do $test$
declare owner uuid := gen_random_uuid(); person uuid := gen_random_uuid(); shop uuid; base jsonb; try jsonb;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Protected templates');
  perform test.add_member(shop, person, 'manager');
  base := '{"pricing":{"enabled":true,"templates":[{"id":"a"}],"auditRanks":[3],"costEditRanks":[]},"branches":[{"id":"main"},{"id":"b-zoo0001"}],
    "branchSettings":{"b-zoo0001":{"pricing":{"pricing":{"templates":[{"id":"b"}]}}}}}';
  create temp table t (shop_id uuid, settings jsonb) on commit drop;
  create trigger b before update on t for each row execute function private.guard_template_change();
  insert into t values (shop, base);
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings) values (shop, owner, base) on conflict (shop_id) do update set settings = excluded.settings;
  set local session_replication_role = origin;
  perform set_config('request.jwt.claim.sub', person::text, true);
  update t set settings = jsonb_set(settings, '{pricing,customRank}', '3');
  foreach try in array array[jsonb_set(base, '{pricing,templates}', '[]'), jsonb_set(base, '{branchSettings,b-zoo0001,pricing,pricing,templates}', '[]'),
    base #- '{branchSettings,b-zoo0001}'] loop
    begin
      update t set settings = try;
      raise exception 'A template changed without the cost permission';
    exception when others then if sqlerrm not like 'Pricing templates hold%' then raise; end if; end;
  end loop;
  perform set_config('request.jwt.claim.sub', owner::text, true);
  update t set settings = jsonb_set(settings, '{pricing,templates}', '[]');
end $test$;
rollback;
