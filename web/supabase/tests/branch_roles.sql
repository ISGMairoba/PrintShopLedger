begin;
do $test$
declare owner uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid(); shop uuid; settings_doc jsonb;
  actor public.shop_members%rowtype; caps jsonb;
begin
  perform set_config('request.jwt.claim.sub',owner::text,true);
  shop:=test.new_shop('Branch roles');
  perform test.add_member(shop,manager,'manager');
  settings_doc:=jsonb_build_object('branches',jsonb_build_array(
    jsonb_build_object('id','main','name','Main'),
    jsonb_build_object('id','b-studio','name','Studio','staffRoles',jsonb_build_object(manager::text,1)),
    jsonb_build_object('id','b-outlet','name','Outlet','staffRoles',jsonb_build_object(manager::text,2))),
    'branchAccess',jsonb_build_object(manager::text,array['*']));
  set local session_replication_role=replica;
  insert into public.business_settings(shop_id,modified_by,settings) values(shop,owner,settings_doc)
    on conflict(shop_id) do update set settings=excluded.settings;
  set local session_replication_role=origin;
  perform public.set_branch_page_limit(shop,'b-studio',1,'["My Account"]');
  perform set_config('request.jwt.claim.sub',manager::text,true);
  select * into actor from private.working_members where user_id=manager and shop_id=shop;
  if actor.rank is distinct from 3 or not private.can_manage_users(shop) then raise exception 'Main demoted'; end if;
  perform set_config('request.headers','{"x-psl-branch":"b-studio"}',true);
  select * into actor from private.working_members where user_id=manager and shop_id=shop for share;
  if actor.rank is distinct from 1 or actor.access_level<>1 or actor.role<>'cashier' or private.can_manage_users(shop) then
    raise exception 'Manager authority survived Cashier override'; end if;
  select x->'branchCaps' into caps from jsonb_array_elements(public.list_my_shops()) x where x->>'id'=shop::text;
  if caps->>'b-studio' is distinct from '1' then raise exception 'Missing reviewer cap'; end if;
  if (select keep_branch from private.branch_view(shop)) is distinct from 'b-studio' then
    raise exception 'Consolidated view survived Cashier override'; end if;
  if public.my_page_limits(shop) is distinct from array['My Account'] then raise exception 'Wrong page rank'; end if;
  begin
    perform public.list_page_limits(shop);
    raise exception 'Cashier retained Manager access';
  exception when insufficient_privilege then null; end;

  perform set_config('request.headers','{"x-psl-branch":"b-outlet"}',true);
  select * into actor from private.working_members where user_id=manager and shop_id=shop;
  if actor.rank is distinct from 2 or actor.role<>'admin' or not private.can_manage_users(shop) then raise exception 'Admin role lost'; end if;
  if (select rank from public.shop_members where user_id=manager and shop_id=shop)<>3 then raise exception 'Base role changed'; end if;
  update public.shop_members set access_level=0 where user_id=manager and shop_id=shop;
  if private.can_manage_users(shop) then raise exception 'Revoked user regained access'; end if;
end $test$;
rollback;
