-- Console audit C-1 and C-3 (issue #320): see a device whose sync keeps failing, and ask a device
-- for a fresh copy of the business from the console.
--
-- A device now reports after a failed sync too, with the error and how many attempts in a row have
-- failed. A successful report clears them. The console can ask a device to download the business
-- again; the device does it on its next sync (its unsent work is sent first) and confirms.

alter table public.devices
  add column if not exists sync_failures integer not null default 0,
  add column if not exists sync_failed_at timestamptz,
  add column if not exists sync_error text,
  add column if not exists fresh_copy_requested_at timestamptz,
  add column if not exists fresh_copy_done_at timestamptz;

create or replace function public.report_device(p_shop uuid, p_device uuid, p_info jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare
  rec public.devices%rowtype;
  who text;
  failure jsonb := case when jsonb_typeof(p_info->'failure') = 'object' then p_info->'failure' end;
begin
  if not public.is_shop_member(p_shop) then raise exception 'Business access denied'; end if;
  if p_device is null or jsonb_typeof(p_info) is distinct from 'object' or octet_length(p_info::text) > 4000 then
    raise exception 'Invalid device report';
  end if;
  select coalesce(m.name, '') into who from public.shop_members m where m.shop_id = p_shop and m.user_id = auth.uid();
  if not exists (select 1 from public.devices d where d.shop_id = p_shop and d.id = p_device) then
    declare lim integer := (select coalesce(s.max_devices, p.max_devices) from public.subscriptions s
                              left join public.plans p on p.id = s.plan_id where s.shop_id = p_shop);
    begin
      if lim is not null and (select count(*) from public.devices d where d.shop_id = p_shop
            and d.last_seen > now() - interval '30 days'
            and not (d.sign_out_requested_at is not null and (d.signed_out_at is null or d.signed_out_at >= d.sign_out_requested_at))) >= lim then
        return jsonb_build_object('signOut', false, 'deviceLimit', lim);
      end if;
    end;
  end if;
  insert into public.devices as d (shop_id, id, name, user_id, user_label, app_version, pending, held, last_synced, history,
                                   last_seen, sync_failures, sync_failed_at, sync_error)
  values (p_shop, p_device, left(coalesce(p_info->>'name', ''), 120), auth.uid(), left(coalesce(who, ''), 160),
    left(coalesce(p_info->>'appVersion', ''), 60),
    greatest(0, least(coalesce((p_info->>'pending')::integer, 0), 1000000)),
    greatest(0, least(coalesce((p_info->>'held')::integer, 0), 1000000)),
    case when p_info->>'lastSynced' ~ '^\d{4}-\d{2}-\d{2}T' then (p_info->>'lastSynced')::timestamptz end,
    case when jsonb_typeof(p_info->'history') = 'object' then p_info->'history' else '{}'::jsonb end,
    now(),
    case when failure is null then 0 else greatest(1, least(coalesce((failure->>'count')::integer, 1), 1000000)) end,
    case when failure is not null then now() end,
    case when failure is not null then left(coalesce(failure->>'message', ''), 300) end)
  on conflict (shop_id, id) do update set
    name = excluded.name, user_id = excluded.user_id, user_label = excluded.user_label, app_version = excluded.app_version,
    pending = excluded.pending, held = excluded.held, last_synced = coalesce(excluded.last_synced, d.last_synced),
    -- A failed sync's report keeps the last History check; only a successful one replaces it.
    history = case when failure is null then excluded.history else d.history end,
    last_seen = now(),
    sync_failures = excluded.sync_failures,
    sync_failed_at = coalesce(excluded.sync_failed_at, d.sync_failed_at),
    sync_error = case when failure is null then null else excluded.sync_error end
  returning * into rec;
  return jsonb_build_object(
    'signOut', rec.sign_out_requested_at is not null and (rec.signed_out_at is null or rec.signed_out_at < rec.sign_out_requested_at),
    'freshCopy', rec.fresh_copy_requested_at is not null
      and (rec.fresh_copy_done_at is null or rec.fresh_copy_done_at < rec.fresh_copy_requested_at));
end $f$;

-- The device has asked for its fresh copy (it downloads on the sync that follows).
create or replace function public.ack_device_fresh_copy(p_shop uuid, p_device uuid) returns void
language plpgsql security definer set search_path to '' as $f$
begin
  if not public.is_shop_member(p_shop) then raise exception 'Business access denied'; end if;
  update public.devices set fresh_copy_done_at = now()
   where shop_id = p_shop and id = p_device and fresh_copy_requested_at is not null;
end $f$;

create or replace function public.console_devices(p_shop uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
begin
  perform private.require_console();
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'userLabel', d.user_label,
      'appVersion', d.app_version, 'pending', d.pending, 'held', d.held, 'lastSynced', d.last_synced,
      'history', d.history, 'firstSeen', d.first_seen, 'lastSeen', d.last_seen,
      'signOutRequestedAt', d.sign_out_requested_at, 'signedOutAt', d.signed_out_at,
      'syncFailures', d.sync_failures, 'syncFailedAt', d.sync_failed_at, 'syncError', d.sync_error,
      'freshCopyRequestedAt', d.fresh_copy_requested_at, 'freshCopyDoneAt', d.fresh_copy_done_at)
    order by d.last_seen desc) from public.devices d where d.shop_id = p_shop), '[]'::jsonb);
end $f$;

create or replace function public.console_device_action(p_shop uuid, p_device uuid, p_action text) returns void
language plpgsql security definer set search_path to '' as $f$
declare label text;
begin
  perform private.require_console();
  select name || coalesce(' · ' || nullif(user_label, ''), '') into label from public.devices where shop_id = p_shop and id = p_device;
  if label is null then raise exception 'Device not found.'; end if;
  if p_action = 'sign-out' then
    update public.devices set sign_out_requested_at = now() where shop_id = p_shop and id = p_device;
  elsif p_action = 'cancel-sign-out' then
    update public.devices set sign_out_requested_at = null where shop_id = p_shop and id = p_device;
  elsif p_action = 'fresh-copy' then
    update public.devices set fresh_copy_requested_at = now() where shop_id = p_shop and id = p_device;
  elsif p_action = 'cancel-fresh-copy' then
    update public.devices set fresh_copy_requested_at = null where shop_id = p_shop and id = p_device;
  elsif p_action = 'forget' then
    delete from public.devices where shop_id = p_shop and id = p_device;
  else raise exception 'Unknown device action.'; end if;
  perform private.console_log(p_shop, 'device.' || p_action, jsonb_build_object('device', label, 'id', p_device));
end $f$;

revoke all on function public.ack_device_fresh_copy(uuid,uuid) from public, anon;
grant execute on function public.ack_device_fresh_copy(uuid,uuid) to authenticated;
