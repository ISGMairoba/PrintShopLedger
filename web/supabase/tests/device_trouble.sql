-- Rollback-only fixture. Console audit C-1 and C-3 (issue #320): a failed sync is visible in the
-- console until the next successful report, and the console can ask a device for a fresh copy.
begin;
do $test$
declare owner uuid := gen_random_uuid(); dev uuid := gen_random_uuid(); shop uuid; device uuid := gen_random_uuid();
  r jsonb; row jsonb;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, created_at)
  values (owner, 'dt-owner@example.invalid', now(), '{}', now()), (dev, 'dt-console@example.invalid', now(), '{}', now());
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Device trouble');
  insert into private.console_members(user_id, name, role) values (dev, 'Console', 'owner');
  set local role authenticated;

  -- A good report, then three failed syncs in a row.
  r := public.report_device(shop, device, jsonb_build_object('name', 'Phone', 'pending', 0, 'held', 0,
    'lastSynced', '2026-12-24T10:00:00Z', 'history', jsonb_build_object('checked', 9)));
  r := public.report_device(shop, device, jsonb_build_object('name', 'Phone', 'pending', 2, 'held', 0,
    'history', '{}'::jsonb, 'failure', jsonb_build_object('message', 'Incomplete branch download.', 'count', 3)));
  if coalesce((r->>'freshCopy')::boolean, true) then raise exception 'Fresh copy asked before the console asked: %', r; end if;

  perform set_config('request.jwt.claim.sub', dev::text, true);
  row := public.console_devices(shop)->0;
  if (row->>'syncFailures')::int <> 3 or row->>'syncError' <> 'Incomplete branch download.' or row->>'syncFailedAt' is null
     or (row->>'pending')::int <> 2 or (row->'history'->>'checked')::int <> 9
     or (row->>'lastSynced')::timestamptz <> '2026-12-24T10:00:00Z' then
    raise exception 'Failure not shown, or the last good sync and History check lost: %', row;
  end if;

  -- The console asks for a fresh copy; the device hears it on its next report and confirms.
  perform public.console_device_action(shop, device, 'fresh-copy');
  perform set_config('request.jwt.claim.sub', owner::text, true);
  r := public.report_device(shop, device, jsonb_build_object('name', 'Phone', 'pending', 0, 'held', 0,
    'lastSynced', '2026-12-25T10:00:00Z', 'history', '{}'::jsonb));
  if not (r->>'freshCopy')::boolean then raise exception 'Fresh copy not passed to the device: %', r; end if;
  perform public.ack_device_fresh_copy(shop, device);
  r := public.report_device(shop, device, jsonb_build_object('name', 'Phone', 'pending', 0, 'held', 0, 'history', '{}'::jsonb));
  if (r->>'freshCopy')::boolean then raise exception 'Fresh copy asked again after it was done: %', r; end if;

  -- A successful report clears the failure; the time of the last failure stays.
  perform set_config('request.jwt.claim.sub', dev::text, true);
  row := public.console_devices(shop)->0;
  if (row->>'syncFailures')::int <> 0 or row->>'syncError' is not null or row->>'syncFailedAt' is null then
    raise exception 'Failure not cleared by a good report: %', row;
  end if;
  if not exists (select 1 from jsonb_array_elements(public.console_activity(shop)) a where a->>'action' = 'device.fresh-copy') then
    raise exception 'Fresh copy not in the Activity log';
  end if;

  -- Someone outside the business can neither report nor confirm for it.
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  begin
    perform public.ack_device_fresh_copy(shop, device);
    raise exception 'Outsider confirmed a fresh copy';
  exception when others then
    if sqlerrm not like '%access denied%' then raise; end if;
  end;
  reset role;
  raise notice 'Device trouble passed';
end $test$;
rollback;
