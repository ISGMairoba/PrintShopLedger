-- Rollback-only fixture. Audit 26 Dec 2026, B1: a branch always sells its own items, plus what it
-- inherits, even when its catalogue comes from a branch that sells only chosen items.
begin;
do $test$
declare owner uuid := gen_random_uuid(); admin uuid := gen_random_uuid(); shop uuid;
  own uuid := gen_random_uuid(); other uuid := gen_random_uuid(); item public.services;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Inherited catalogue');
  perform test.add_member(shop, admin, 'admin', 'kid-admin');
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings)
  values (shop, owner, jsonb_build_object(
    'branches', jsonb_build_array(jsonb_build_object('id', 'main', 'name', 'Main branch'),
      jsonb_build_object('id', 'b-zoo0001', 'name', 'Zoo Road', 'sells', 'chosen'),
      jsonb_build_object('id', 'b-kid0001', 'name', 'Kid shop', 'sells', 'inherit', 'inheritFrom', 'b-zoo0001')),
    'branchAccess', jsonb_build_object(admin::text, jsonb_build_array('b-kid0001'))))
  on conflict (shop_id) do update set settings = excluded.settings;
  set local session_replication_role = origin;

  -- The owner adds an item at main that Zoo Road does not sell.
  set local role authenticated;
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.created',
    'data', jsonb_build_object('id', other, 'description', 'Binding', 'materialId', null, 'price', 10000, 'modifiedBy', owner)));
  -- The Kid shop admin adds an item at the Kid shop: it is the Kid shop's own.
  perform set_config('request.jwt.claim.sub', admin::text, true);
  perform set_config('request.headers', '{"x-psl-branch":"b-kid0001"}', true);
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.created',
    'data', jsonb_build_object('id', own, 'description', 'Kid sticker', 'materialId', null, 'price', 20000, 'modifiedBy', admin)));
  reset role;
  if (select owner_branch from public.services where id = own) is distinct from 'b-kid0001' then
    raise exception 'The Kid shop item is not its own';
  end if;

  -- The Kid shop sells its own item...
  select * into item from public.services where id = own;
  perform private.assert_sold_here(shop, item);
  -- ...but not an item its catalogue's source does not sell.
  select * into item from public.services where id = other;
  begin
    perform private.assert_sold_here(shop, item);
    raise exception 'The Kid shop sold an item Zoo Road does not sell';
  exception when sqlstate 'PT409' then null;
  end;
  -- Zoo Road does not sell the Kid shop's own item.
  perform set_config('request.headers', '{"x-psl-branch":"b-zoo0001"}', true);
  select * into item from public.services where id = own;
  begin
    perform private.assert_sold_here(shop, item);
    raise exception 'Zoo Road sold the Kid shop''s item';
  exception when sqlstate 'PT409' then null;
  end;
end $test$;
rollback;
