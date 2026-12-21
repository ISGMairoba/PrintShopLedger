begin;
do $test$
declare owner uuid:=gen_random_uuid(); shop uuid; item public.services; svc uuid:=gen_random_uuid();
begin
  perform set_config('request.jwt.claim.sub',owner::text,true);
  shop:=test.new_shop('Catalogue');
  set local session_replication_role=replica;
  insert into public.business_settings(shop_id,modified_by,settings)
    values(shop,owner,'{"branches":[{"id":"main","sells":"chosen"},{"id":"b-print01","inheritFrom":"main","sells":"inherit"},{"id":"b-print02","inheritFrom":"b-print01","sells":"inherit"},{"id":"b-other01","inheritFrom":"main"}]}')
    on conflict(shop_id) do update set settings=excluded.settings;
  insert into public.services(id,shop_id,description,price,created_by,created_by_label,modified_by,modified_by_label,last_event_id)
    values(svc,shop,'Bag',50000,owner,'Owner',owner,'Owner',gen_random_uuid());
  set local session_replication_role=origin;
  perform public.set_item_branches(shop,svc,array['b-print02']);
  select * into item from public.services where shop_id=shop and id=svc;
  begin
    perform private.assert_sold_here(shop,item);
    raise exception 'Main accepted excluded item';
  exception when sqlstate 'PT409' then null; end;
  perform set_config('request.headers','{"x-psl-branch":"b-other01"}',true);
  perform private.assert_sold_here(shop,item);
  perform set_config('request.headers','{"x-psl-branch":"b-print02"}',true);
  begin
    perform private.assert_sold_here(shop,item);
    raise exception 'Inherited list ignored';
  exception when sqlstate 'PT409' then null; end;
  perform public.set_branch_items(shop,'main',array[svc]);
  select * into item from public.services where shop_id=shop and id=svc;
  perform private.assert_sold_here(shop,item);
  perform public.set_item_branches(shop,svc,array['main']);
  if not exists(select from public.services where id=svc and sold_at ? 'main' and sold_at ? 'b-print02') then raise exception 'Missing main'; end if;
end $test$;
rollback;
