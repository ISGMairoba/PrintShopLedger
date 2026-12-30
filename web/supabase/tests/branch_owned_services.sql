-- Rollback-only fixture. Branch services stage 1 (plans/branch-services.md): an item made at a branch
-- belongs to it; shared items are changed from main or by the General Manager; a branch's item is
-- sold only there; the General Manager can make it shared.
begin;
do $test$
declare owner uuid := gen_random_uuid(); admin uuid := gen_random_uuid(); shop uuid;
  shared uuid := gen_random_uuid(); own uuid := gen_random_uuid(); item public.services; ledger jsonb;
  ev jsonb;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Branch items');
  perform test.add_member(shop, admin, 'admin', 'zoo-admin');
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings)
  values (shop, owner, jsonb_build_object(
    'branches', jsonb_build_array(jsonb_build_object('id', 'main', 'name', 'Main branch'),
      jsonb_build_object('id', 'b-zoo0001', 'name', 'Zoo Road')),
    'branchAccess', jsonb_build_object(admin::text, jsonb_build_array('b-zoo0001'))))
  on conflict (shop_id) do update set settings = excluded.settings;
  set local session_replication_role = origin;
  set local role authenticated;

  -- The owner adds a shared item at main.
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.created',
    'data', jsonb_build_object('id', shared, 'description', 'Design', 'materialId', null, 'price', 10000, 'modifiedBy', owner)));
  -- The Zoo Road admin adds one at Zoo Road: it is Zoo Road's.
  perform set_config('request.jwt.claim.sub', admin::text, true);
  perform set_config('request.headers', '{"x-psl-branch":"b-zoo0001"}', true);
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.created',
    'data', jsonb_build_object('id', own, 'description', 'Zoo banner', 'materialId', null, 'price', 20000, 'modifiedBy', admin)));
  reset role;
  if (select owner_branch from public.services where id = own) is distinct from 'b-zoo0001'
     or (select owner_branch from public.services where id = shared) is not null then
    raise exception 'Owners not set as made';
  end if;
  set local role authenticated;

  -- Zoo Road changes its own item, not the shared one.
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
    'data', jsonb_build_object('id', own, 'description', 'Zoo banner XL', 'materialId', null, 'price', 25000,
      'baseVersion', 1, 'modifiedBy', admin)));
  ev := jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
    'data', jsonb_build_object('id', shared, 'description', 'Design (Zoo)', 'materialId', null, 'price', 1,
      'baseVersion', 1, 'modifiedBy', admin));
  begin
    perform public.apply_service_event(shop, ev);
    raise exception 'A branch changed a shared item';
  exception when sqlstate 'PT409' then
    if sqlerrm not like 'Design belongs to the business.%' then raise; end if;
  end;

  -- Sold only at Zoo Road.
  reset role;
  select * into item from public.services where id = own;
  perform private.assert_sold_here(shop, item);
  perform set_config('request.headers', '{}', true);
  begin
    perform private.assert_sold_here(shop, item);
    raise exception 'Zoo Road''s item sold at main';
  exception when sqlstate 'PT409' then
    if sqlerrm <> 'Zoo banner XL belongs to Zoo Road and is not sold at this branch' then raise; end if;
  end;

  -- The General Manager changes either from anywhere, sees the owner, and can make it shared.
  perform set_config('request.jwt.claim.sub', owner::text, true);
  set local role authenticated;
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
    'data', jsonb_build_object('id', own, 'description', 'Zoo banner XL', 'materialId', null, 'price', 26000,
      'baseVersion', 2, 'modifiedBy', owner)));
  ledger := public.get_ledger(shop);
  if (select x->>'ownerBranch' from jsonb_array_elements(ledger->'services') x where x->>'id' = own::text) <> 'b-zoo0001' then
    raise exception 'Owner not sent to devices';
  end if;
  perform set_config('request.jwt.claim.sub', admin::text, true);
  begin
    perform public.set_service_owner(shop, own, null, 'Share it');
    raise exception 'An admin changed who owns an item';
  exception when sqlstate '42501' then null;
  end;
  perform set_config('request.jwt.claim.sub', owner::text, true);
  perform public.set_service_owner(shop, own, null, 'Every branch sells it now');
  reset role;
  if (select owner_branch from public.services where id = own) is not null then raise exception 'Not made shared'; end if;
  raise notice 'Branch owned services passed';
end $test$;
rollback;
