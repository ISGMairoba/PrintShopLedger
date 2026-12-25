-- Console audit C-18 (issue #320): remove a business, with a 7-day wait that can be cancelled.
--
-- A console owner asks for removal (business name typed and a reason). The business is suspended at
-- once, with a message, and can be brought back with Cancel removal during the 7 days. After them, a
-- console owner removes it: everything the business holds (its records, people, devices, plan and
-- payments) is copied into a server backup first, then the business is removed. The backup stays
-- after the business is gone, under its name, in the console's Removed businesses list.

alter table private.business_backups add column if not exists shop_name text not null default '';
update private.business_backups b set shop_name = s.name from public.shops s where s.id = b.shop_id and b.shop_name = '';
alter table private.business_backups alter column shop_id drop not null;
alter table private.business_backups drop constraint if exists business_backups_shop_id_fkey;
alter table private.business_backups add constraint business_backups_shop_id_fkey
  foreign key (shop_id) references public.shops(id) on delete set null;
alter table private.business_backups drop constraint if exists business_backups_kind_check;
alter table private.business_backups add constraint business_backups_kind_check
  check (kind in ('reset', 'manual', 'restore', 'remove'));

create table if not exists private.business_removals (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  requested_at timestamptz not null default now(),
  requested_by uuid,
  reason text not null,
  -- The subscription as it was, put back if the removal is cancelled.
  before jsonb
);
revoke all on private.business_removals from public, anon, authenticated;

-- Backups name their business, so they still read right after it is removed.
create or replace function private.backup_business(p_shop uuid, p_kind text, p_reason text) returns uuid
language plpgsql security definer set search_path to '' as $f$
declare b uuid; t record;
begin
  insert into private.business_backups(shop_id, shop_name, kind, reason, made_by, made_by_name)
  values (p_shop, coalesce((select name from public.shops where id = p_shop), ''), p_kind, btrim(coalesce(p_reason, '')),
    auth.uid(), coalesce((select name from private.console_members where user_id = auth.uid()), ''))
  returning id into b;
  for t in
    select x.s, x.t from private.business_tables() x
    union
    -- A removal also keeps what a reset leaves: people, devices, plan and payments.
    select c.table_schema::text, c.table_name::text from information_schema.columns c
      join information_schema.tables y on y.table_schema = c.table_schema and y.table_name = c.table_name
       and y.table_type = 'BASE TABLE'
     where p_kind = 'remove' and c.column_name = 'shop_id' and c.table_schema in ('public', 'private')
       and (c.table_schema || '.' || c.table_name) = any(private.reset_keeps())
       and (c.table_schema || '.' || c.table_name) not in ('private.business_backups', 'public.console_actions')
  loop
    execute format('insert into private.business_backup_rows(backup_id, tbl, row) select $1, %L, to_jsonb(r) from %I.%I r where r.shop_id = $2',
      t.s || '.' || t.t, t.s, t.t) using b, p_shop;
  end loop;
  update private.business_backups set
    row_count = (select count(*) from private.business_backup_rows where backup_id = b),
    bytes = (select coalesce(sum(pg_column_size(row)), 0) from private.business_backup_rows where backup_id = b)
   where id = b;
  return b;
end $f$;

create or replace function public.console_request_removal(p_shop uuid, p_name text, p_reason text) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare shop_name text; sub jsonb;
begin
  perform private.require_console(true);
  select name into shop_name from public.shops where id = p_shop for update;
  if shop_name is null then raise exception 'Business not found.'; end if;
  if btrim(coalesce(p_name, '')) <> btrim(shop_name) then raise exception 'Type the business name exactly to remove it.'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for removing this business.'; end if;
  if exists (select 1 from private.business_removals where shop_id = p_shop) then
    raise exception 'Removal is already asked for this business.';
  end if;
  select to_jsonb(s) into sub from public.subscriptions s where s.shop_id = p_shop;
  insert into private.business_removals(shop_id, requested_by, reason, before)
  values (p_shop, auth.uid(), btrim(p_reason), sub);
  -- Suspended at once, so nobody keeps working in a business about to go.
  insert into public.subscriptions as s (shop_id, status, message, updated_by)
  values (p_shop, 'suspended', 'This business is being closed. Contact PrintShopLedger.', auth.uid())
  on conflict (shop_id) do update set status = 'suspended',
    message = 'This business is being closed. Contact PrintShopLedger.', updated_by = auth.uid(), updated_at = now();
  perform private.console_log(p_shop, 'business.removal_asked', '{}'::jsonb, btrim(p_reason));
  return jsonb_build_object('removableAt', now() + interval '7 days');
end $f$;

create or replace function public.console_cancel_removal(p_shop uuid, p_reason text) returns void
language plpgsql security definer set search_path to '' as $f$
declare rec private.business_removals%rowtype;
begin
  perform private.require_console(true);
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for keeping this business.'; end if;
  delete from private.business_removals where shop_id = p_shop returning * into rec;
  if rec.shop_id is null then raise exception 'No removal is asked for this business.'; end if;
  if rec.before is null then
    delete from public.subscriptions where shop_id = p_shop;
  else
    update public.subscriptions set status = rec.before->>'status', message = coalesce(rec.before->>'message', ''),
      updated_by = auth.uid(), updated_at = now()
     where shop_id = p_shop;
  end if;
  perform private.console_log(p_shop, 'business.removal_cancelled', '{}'::jsonb, btrim(p_reason));
end $f$;

create or replace function public.console_remove_business(p_shop uuid, p_name text) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare shop_name text; rec private.business_removals%rowtype; b uuid; t record; n integer; total integer := 0;
begin
  perform private.require_console(true);
  select name into shop_name from public.shops where id = p_shop for update;
  if shop_name is null then raise exception 'Business not found.'; end if;
  if btrim(coalesce(p_name, '')) <> btrim(shop_name) then raise exception 'Type the business name exactly to remove it.'; end if;
  select * into rec from private.business_removals where shop_id = p_shop;
  if rec.shop_id is null then raise exception 'Ask for removal first; it waits 7 days.'; end if;
  if rec.requested_at > now() - interval '7 days' then
    raise exception 'This business can be removed from %.', to_char((rec.requested_at + interval '7 days') at time zone 'Africa/Lagos', 'DD Mon YYYY HH24:MI');
  end if;
  b := private.backup_business(p_shop, 'remove', rec.reason);
  -- The console history stays, without the business.
  perform private.console_log(p_shop, 'business.removed', jsonb_build_object('business', shop_name, 'backup', b), rec.reason);
  set local session_replication_role = replica;
  for t in
    select c.table_schema::text s, c.table_name::text tb from information_schema.columns c
      join information_schema.tables y on y.table_schema = c.table_schema and y.table_name = c.table_name
       and y.table_type = 'BASE TABLE'
     where c.column_name = 'shop_id' and c.table_schema in ('public', 'private')
       and (c.table_schema || '.' || c.table_name) not in ('private.business_backups', 'public.console_actions')
  loop
    execute format('delete from %I.%I where shop_id = $1', t.s, t.tb) using p_shop;
    get diagnostics n = row_count;
    total := total + n;
  end loop;
  set local session_replication_role = origin;
  if total <> (select row_count from private.business_backups where id = b) then
    raise exception 'Removal stopped: the backup does not match what would be removed.';
  end if;
  update public.console_actions set shop_id = null where shop_id = p_shop;
  update private.business_backups set shop_id = null where shop_id = p_shop;
  delete from public.shops where id = p_shop;
  return jsonb_build_object('backup', b, 'rows', total);
end $f$;

-- Removal state for one business, and the backups of removed businesses.
create or replace function public.console_removal(p_shop uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
begin
  perform private.require_console();
  return (select jsonb_build_object('requestedAt', r.requested_at, 'reason', r.reason,
      'removableAt', r.requested_at + interval '7 days',
      'requestedBy', (select name from private.console_members m where m.user_id = r.requested_by))
    from private.business_removals r where r.shop_id = p_shop);
end $f$;

create or replace function public.console_removed_businesses() returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
begin
  perform private.require_console();
  return coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.shop_name, 'reason', b.reason,
      'madeBy', b.made_by_name, 'madeAt', b.made_at, 'rows', b.row_count, 'bytes', b.bytes) order by b.made_at desc)
    from private.business_backups b where b.shop_id is null and b.kind = 'remove'), '[]'::jsonb);
end $f$;

revoke all on function public.console_request_removal(uuid,text,text), public.console_cancel_removal(uuid,text),
  public.console_remove_business(uuid,text), public.console_removal(uuid), public.console_removed_businesses()
  from public, anon;
grant execute on function public.console_request_removal(uuid,text,text), public.console_cancel_removal(uuid,text),
  public.console_remove_business(uuid,text), public.console_removal(uuid), public.console_removed_businesses()
  to authenticated;
