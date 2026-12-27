-- Every reduction of access makes the next "only changes" download a whole new copy; other settings don't.
begin;
do $test$
declare owner uuid := gen_random_uuid(); person uuid := gen_random_uuid(); shop uuid; base jsonb; change jsonb; since text; got jsonb;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Permission changes');
  perform test.add_member(shop, person, 'admin');
  base := '{"pricing":{"enabled":true,"templates":[],"auditRanks":[2,3]},"branches":[{"id":"main"},{"id":"b-zoo0001"}],
    "branchSettings":{"b-zoo0001":{"pricing":{"pricing":{"customRank":3}}}}}'::jsonb
    || jsonb_build_object('branchAccess', jsonb_build_object(person, '["main","b-zoo0001"]'::jsonb));
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings) values (shop, owner, base) on conflict (shop_id) do update set settings = excluded.settings;
  set local session_replication_role = origin;
  -- Only the reset triggers are under test, not whether these are complete settings.
  alter table public.business_settings disable trigger user;
  -- (Without the migration under test the trigger is not there.)
  if exists (select from pg_trigger where tgname = 'reset_on_money_permissions') then
    alter table public.business_settings enable trigger reset_on_money_permissions;
  end if;
  alter table public.business_settings enable trigger reset_on_visibility;

  for change in select * from jsonb_array_elements(jsonb_build_array(
      '[false, "another setting", {"set":["pricing","customRank"],"to":3}]'::jsonb,
      '[true, "who sees costs", {"set":["pricing","auditRanks"],"to":[3]}]'::jsonb,
      '[true, "who changes costs", {"set":["pricing","costEditRanks"],"to":[]}]'::jsonb,
      '[true, "who changes prices", {"set":["pricing","priceEditRanks"],"to":[3]}]'::jsonb,
      '[true, "who sees profit", {"set":["pricing","profitRanks"],"to":[3]}]'::jsonb,
      '[true, "a branch''s own setting", {"set":["branchSettings","b-zoo0001","pricing","pricing","auditRanks"],"to":[]}]'::jsonb,
      jsonb_build_array(true, 'the branches someone works at', jsonb_build_object('set', jsonb_build_array('branchAccess', person), 'to', '["main"]'::jsonb)))) loop
    -- As if the last download was after everything so far.
    delete from private.ledger_resets where shop_id = shop;
    since := pg_current_xact_id()::text;
    update public.business_settings set settings = jsonb_set(settings, array(select jsonb_array_elements_text(change->2->'set')), change->2->'to') where shop_id = shop;
    perform set_config('request.jwt.claim.sub', person::text, true);
    got := public.get_ledger_changes(shop, since);
    if (got->>'full')::boolean is distinct from (change->>0)::boolean then raise exception '%: full is %', change->>1, got->>'full'; end if;
  end loop;

  delete from private.ledger_resets where shop_id = shop;
  update public.shop_members set role = 'cashier', rank = 1, access_level = 1 where shop_id = shop and user_id = person;
  if not (public.get_ledger_changes(shop, since)->>'full')::boolean then raise exception 'A lower rank kept the old copy'; end if;
end $test$;
rollback;
