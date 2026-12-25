-- Console audit C-18 and C-19 (issue #320): reset a business's data from the console, with a backup
-- kept on the server first, and a list of those backups.
--
-- Reset keeps the business, its people (with their sign-ins and PINs), its devices, its plan and
-- subscription payments, its console history and notices. Everything else (sales, payments,
-- customers, catalogue, stock, expenses, settings, history) is copied into a backup and then removed.
-- A new business's default money accounts are made again, and every device downloads the empty
-- business on its next sync. Console owners only, with the business name typed and a reason.

create table if not exists private.business_backups (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  kind text not null check (kind in ('reset', 'manual')),
  reason text not null default '',
  made_by uuid,
  made_by_name text not null default '',
  made_at timestamptz not null default now(),
  row_count integer not null default 0,
  bytes bigint not null default 0
);
-- Rows are keyed by backup, not by business, so no business-wide sweep ever touches them.
create table if not exists private.business_backup_rows (
  backup_id uuid not null references private.business_backups(id) on delete cascade,
  tbl text not null,
  row jsonb not null
);
create index if not exists business_backup_rows_backup on private.business_backup_rows(backup_id);
create index if not exists business_backups_shop on private.business_backups(shop_id, made_at desc);
revoke all on private.business_backups, private.business_backup_rows from public, anon, authenticated;

-- What a reset keeps: the business itself and the people, devices, plan and console history around it.
create or replace function private.reset_keeps() returns text[]
language sql immutable set search_path to '' as $f$
  select array['public.shop_members', 'public.business_accounts', 'private.business_registrations',
    'private.registration_mail', 'private.print_signing_keys', 'public.devices', 'public.device_problems',
    'public.notices', 'private.ledger_resets', 'public.console_actions', 'public.subscriptions',
    'public.subscription_payments', 'private.page_limits', 'private.member_pins', 'private.staff_login_failures',
    'private.business_backups']
$f$;

create or replace function private.business_tables() returns table(s text, t text)
language sql stable set search_path to '' as $f$
  select c.table_schema::text, c.table_name::text from information_schema.columns c
    join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name
     and x.table_type = 'BASE TABLE'
   where c.column_name = 'shop_id' and c.table_schema in ('public', 'private')
     and not (c.table_schema || '.' || c.table_name) = any(private.reset_keeps())
   order by 1, 2
$f$;

-- Copy every row a reset would remove into a new backup; returns its id.
create or replace function private.backup_business(p_shop uuid, p_kind text, p_reason text) returns uuid
language plpgsql security definer set search_path to '' as $f$
declare b uuid; t record;
begin
  insert into private.business_backups(shop_id, kind, reason, made_by, made_by_name)
  values (p_shop, p_kind, btrim(coalesce(p_reason, '')), auth.uid(),
    coalesce((select name from private.console_members where user_id = auth.uid()), ''))
  returning id into b;
  for t in select * from private.business_tables() loop
    execute format('insert into private.business_backup_rows(backup_id, tbl, row) select $1, %L, to_jsonb(r) from %I.%I r where r.shop_id = $2',
      t.s || '.' || t.t, t.s, t.t) using b, p_shop;
  end loop;
  update private.business_backups set
    row_count = (select count(*) from private.business_backup_rows where backup_id = b),
    bytes = (select coalesce(sum(pg_column_size(row)), 0) from private.business_backup_rows where backup_id = b)
   where id = b;
  return b;
end $f$;

create or replace function public.console_reset_business(p_shop uuid, p_name text, p_reason text) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare b uuid; t record; n integer; total integer := 0; counts jsonb := '{}'; shop_name text;
begin
  perform private.require_console(true);
  select name into shop_name from public.shops where id = p_shop for update;
  if shop_name is null then raise exception 'Business not found.'; end if;
  if btrim(coalesce(p_name, '')) <> btrim(shop_name) then raise exception 'Type the business name exactly to reset it.'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for resetting this business.'; end if;
  b := private.backup_business(p_shop, 'reset', p_reason);
  -- Every row of this business goes, so their order does not matter; per-row guards are skipped.
  set local session_replication_role = replica;
  for t in select * from private.business_tables() loop
    execute format('delete from %I.%I where shop_id = $1', t.s, t.t) using p_shop;
    get diagnostics n = row_count;
    total := total + n;
    if n > 0 then counts := counts || jsonb_build_object(t.t, n); end if;
  end loop;
  set local session_replication_role = origin;
  if total <> (select row_count from private.business_backups where id = b) then
    raise exception 'Reset stopped: the backup does not match what would be removed.';
  end if;
  perform private.create_default_accounts(p_shop);
  insert into private.ledger_resets(shop_id, changed) values (p_shop, pg_current_xact_id())
    on conflict (shop_id) do update set changed = excluded.changed;
  perform private.console_log(p_shop, 'business.reset', jsonb_build_object('backup', b, 'rows', total, 'tables', counts),
    btrim(p_reason));
  return jsonb_build_object('backup', b, 'rows', total);
end $f$;

create or replace function public.console_business_backups(p_shop uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
begin
  perform private.require_console();
  return coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'kind', b.kind, 'reason', b.reason,
      'madeBy', b.made_by_name, 'madeAt', b.made_at, 'rows', b.row_count, 'bytes', b.bytes) order by b.made_at desc)
    from private.business_backups b where b.shop_id = p_shop), '[]'::jsonb);
end $f$;

revoke all on function private.reset_keeps(), private.business_tables(), private.backup_business(uuid,text,text)
  from public, anon, authenticated;
revoke all on function public.console_reset_business(uuid,text,text), public.console_business_backups(uuid) from public, anon;
grant execute on function public.console_reset_business(uuid,text,text), public.console_business_backups(uuid) to authenticated;

-- C-15: the console can save settings for a business that has never saved them (a new business, or
-- one just reset), starting from the defaults. Version 0 means "nothing saved yet".
create or replace function public.console_save_business_settings(p_shop uuid, p_version integer, p_settings jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare before jsonb; result public.business_settings%rowtype; changed text[];
begin
  perform private.require_console();
  if jsonb_typeof(p_settings) is distinct from 'object' then raise exception 'Invalid business settings'; end if;
  perform 1 from public.shops where id = p_shop for update;
  if not found then raise exception 'Business not found.'; end if;
  select settings into before from public.business_settings where shop_id = p_shop;
  if before is null then
    if p_version <> 0 then
      raise exception 'Business settings changed. Reload the saved version before editing.' using errcode = 'PT409';
    end if;
    insert into public.business_settings(shop_id, settings, modified_by) values (p_shop, p_settings, auth.uid())
    on conflict do nothing returning * into result;
  else
    update public.business_settings set settings = p_settings where shop_id = p_shop and version = p_version
    returning * into result;
  end if;
  if result.shop_id is null then
    raise exception 'Business settings changed. Reload the saved version before editing.' using errcode = 'PT409';
  end if;
  select coalesce(array_agg(k order by k), '{}') into changed from (
    select key k from jsonb_each(p_settings) where before->key is distinct from value
    union select key from jsonb_each(coalesce(before, '{}'::jsonb)) where not p_settings ? key) x;
  perform private.console_log(p_shop, 'settings.saved', jsonb_build_object('version', result.version,
    'changed', to_jsonb(changed), 'first', before is null));
  return to_jsonb(result);
end $f$;
