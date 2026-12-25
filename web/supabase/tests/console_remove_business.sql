-- Rollback-only fixture. Console audit C-18 (issue #320): removing a business waits 7 days and can be
-- cancelled; when it goes, everything it held is in a backup that outlives it.
begin;
do $test$
declare owner uuid := gen_random_uuid(); other_owner uuid := gen_random_uuid(); dev uuid := gen_random_uuid();
  staff uuid := gen_random_uuid(); shop uuid; other uuid; r jsonb; b jsonb; refused text;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, created_at)
  values (dev, 'rm-console@example.invalid', now(), '{}', now());
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Closing down');
  perform test.add_member(shop, staff, 'cashier', 'ada');
  perform set_config('request.jwt.claim.sub', other_owner::text, true);
  other := test.new_shop('Staying open');
  insert into private.console_members(user_id, name, role) values (dev, 'Console', 'owner');
  insert into public.subscriptions(shop_id, status, expires_at, message) values (other, 'active', now() + interval '30 days', 'Hello');

  perform set_config('request.jwt.claim.sub', dev::text, true);
  set local role authenticated;
  -- Asking needs the name and a reason; removing needs the ask, then 7 days.
  begin
    perform public.console_request_removal(shop, 'Closing', 'Owner closed the shop');
    raise exception 'Asked with the wrong name';
  exception when others then
    if sqlerrm <> 'Type the business name exactly to remove it.' then raise; end if;
  end;
  begin
    perform public.console_remove_business(shop, 'Closing down');
    raise exception 'Removed without asking';
  exception when others then
    if sqlerrm <> 'Ask for removal first; it waits 7 days.' then raise; end if;
  end;
  perform public.console_request_removal(shop, 'Closing down', 'Owner closed the shop');
  if public.console_subscription(shop)->'subscription'->>'status' <> 'suspended' then raise exception 'Not suspended at once'; end if;
  if public.console_removal(shop)->>'reason' <> 'Owner closed the shop' then raise exception 'Removal not shown'; end if;
  begin
    perform public.console_remove_business(shop, 'Closing down');
    raise exception 'Removed before 7 days';
  exception when others then
    if sqlerrm not like 'This business can be removed from%' then raise; end if;
  end;

  -- Cancelling puts the subscription back as it was.
  perform public.console_request_removal(other, 'Staying open', 'Testing');
  perform public.console_cancel_removal(other, 'Owner changed their mind');
  if public.console_subscription(other)->'subscription'->>'status' <> 'active'
     or public.console_subscription(other)->'subscription'->>'message' <> 'Hello'
     or public.console_removal(other) is not null then
    raise exception 'Cancel did not put the business back';
  end if;

  -- 7 days later the business goes; its backup stays, under its name.
  reset role;
  update private.business_removals set requested_at = now() - interval '8 days' where shop_id = shop;
  set local role authenticated;
  r := public.console_remove_business(shop, 'Closing down');
  b := public.console_removed_businesses()->0;
  if b->>'name' <> 'Closing down' or (b->>'rows')::int <> (r->>'rows')::int or b->>'reason' <> 'Owner closed the shop' then
    raise exception 'Removed business not listed with its backup: % %', r, b;
  end if;
  reset role;
  if exists (select 1 from public.shops where id = shop) or exists (select 1 from public.shop_members where shop_id = shop) then
    raise exception 'Business still there';
  end if;
  if not exists (select 1 from private.business_backup_rows where backup_id = (r->>'backup')::uuid
      and tbl = 'public.shop_members' and row->>'user_id' = staff::text) then
    raise exception 'People not in the removal backup';
  end if;
  if not exists (select 1 from public.console_actions where shop_id is null and action = 'business.removed'
      and details->>'business' = 'Closing down') then
    raise exception 'Removal not kept in the Activity log';
  end if;
  if not exists (select 1 from public.shops where id = other) then raise exception 'Another business was removed'; end if;
  raise notice 'Console remove business passed';
end $test$;
rollback;
