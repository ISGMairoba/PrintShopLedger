-- Rollback-only fixture (audit O1): below General Manager, no kind of change to an item is accepted
-- away from its owner, whichever screen or old app version sent it.
begin;
do $test$
declare owner uuid := gen_random_uuid(); admin uuid := gen_random_uuid(); manager uuid := gen_random_uuid(); shop uuid;
  shared uuid := gen_random_uuid(); zoo uuid := gen_random_uuid(); who uuid; k text; ev jsonb; c record; msg text; n int := 0;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Editors');
  perform test.add_member(shop, admin, 'admin', 'zoo-admin');
  perform test.add_member(shop, manager, 'manager', 'zoo-manager');
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings)
  values (shop, owner, jsonb_build_object(
    'branches', jsonb_build_array(jsonb_build_object('id', 'main', 'name', 'Main branch'),
      jsonb_build_object('id', 'b-zoo0001', 'name', 'Zoo Road')),
    'branchAccess', jsonb_build_object(admin::text, jsonb_build_array('main', 'b-zoo0001'), manager::text, jsonb_build_array('*'))))
  on conflict (shop_id) do update set settings = excluded.settings;
  set local session_replication_role = origin;
  insert into public.services(id, shop_id, description, price, created_by, created_by_label, modified_by, modified_by_label, last_event_id, owner_branch)
  values (shared, shop, 'Shared card', 100, owner, 'O', owner, 'O', gen_random_uuid(), null),
    (zoo, shop, 'Zoo card', 100, owner, 'O', owner, 'O', gen_random_uuid(), 'b-zoo0001');
  set local role authenticated;
  foreach who in array array[admin, manager] loop
    perform set_config('request.jwt.claim.sub', who::text, true);
    foreach k in array array['service.updated','service.archived','service.restored','service.display_set'] loop
      for c in select * from (values (shared, 'b-zoo0001'), (zoo, 'main')) x(item, here) loop
        perform set_config('request.headers', jsonb_build_object('x-psl-branch', c.here)::text, true);
        ev := jsonb_build_object('id', gen_random_uuid(), 'kind', k, 'data', jsonb_build_object('id', c.item, 'baseVersion', 1,
          'description', 'Changed', 'price', 1, 'materialId', null, 'icon', '', 'category', '', 'modifiedBy', who));
        msg := '';
        begin
          if k = 'service.display_set' then perform public.apply_service_display_event(shop, ev);
          else perform public.apply_service_event(shop, ev); end if;
        exception when sqlstate 'PT409' then msg := sqlerrm;
        end;
        if msg not like '% belongs to %' then raise exception '% at % was not refused for its owner: %', k, c.here, msg; end if;
        n := n + 1;
      end loop;
    end loop;
  end loop;
  reset role;
  if n <> 16 or (select sum(version) from public.services where shop_id = shop) <> 2 then raise exception 'Something changed (% checks)', n; end if;
end $test$;
rollback;
