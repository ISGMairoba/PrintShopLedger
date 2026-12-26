-- Rollback-only fixture. Audit 26 Dec 2026, K1: a scheduled removal is not business data. A reset
-- or a restore must not drop it or bring an old one back, so Cancel removal still puts the plan back.
begin;
do $test$
declare owner uuid := gen_random_uuid(); dev uuid := gen_random_uuid(); shop uuid; r jsonb; old uuid;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, created_at)
  values (dev, 'k1-console@example.invalid', now(), '{}', now());
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Closing soon');
  insert into private.console_members(user_id, name, role) values (dev, 'Console', 'owner');
  insert into public.subscriptions(shop_id, status, expires_at, message) values (shop, 'active', now() + interval '30 days', 'Paid');
  perform set_config('request.jwt.claim.sub', dev::text, true);
  set local role authenticated;

  -- A backup taken before the removal was asked for.
  r := public.console_reset_business(shop, 'Closing soon', 'Clean start');
  old := (r->>'backup')::uuid;
  perform public.console_request_removal(shop, 'Closing soon', 'Owner is closing');

  -- A reset while the removal waits keeps it.
  perform public.console_reset_business(shop, 'Closing soon', 'Reset again');
  if public.console_removal(shop) is null then raise exception 'The reset dropped the scheduled removal'; end if;

  -- So does a restore.
  perform public.console_restore_business(shop, old, 'Closing soon', 'Restore');
  if public.console_removal(shop) is null then raise exception 'The restore dropped the scheduled removal'; end if;

  -- Cancel still puts the plan back as it was.
  perform public.console_cancel_removal(shop, 'Owner changed their mind');
  if public.console_subscription(shop)->'subscription'->>'status' <> 'active' then
    raise exception 'The plan did not come back';
  end if;

  -- A restore of a backup that holds a removal (taken before this fix) must not bring it back.
  reset role;
  insert into private.business_backup_rows(backup_id, tbl, row)
    values (old, 'private.business_removals', jsonb_build_object('shop_id', shop, 'requested_by', dev,
      'reason', 'Old removal', 'requested_at', now() - interval '30 days', 'before', null));
  update private.business_backups set row_count = row_count + 1 where id = old;
  set local role authenticated;
  perform public.console_restore_business(shop, old, 'Closing soon', 'Restore an old backup');
  if public.console_removal(shop) is not null then raise exception 'An old removal came back with a restore'; end if;
end $test$;
rollback;
