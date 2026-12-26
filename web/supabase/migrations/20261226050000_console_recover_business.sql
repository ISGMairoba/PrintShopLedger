-- Audit 26 Dec 2026, K2: bring a removed business back from its removal backup.
--
-- A removal backup holds everything the business had: its records, people, devices, plan and
-- payments (console_remove_business). From now on it also holds the business's own row (name,
-- currency, when it was made). Recovering puts it all back under the business's own id, links the
-- backup to it again and logs it. The business comes back suspended, as it was when removed, with no
-- removal waiting: a console owner then sets its plan. Devices download it again on their next sync.
-- Console owners only, with the business name typed and a reason; each backup recovers once.

-- 1. Removal backups also keep the business's own row.
do $mig$
declare src text; out text;
begin
  src := pg_get_functiondef('private.backup_business(uuid,text,text)'::regprocedure);
  out := replace(src,
    $a$  update private.business_backups set
    row_count =$a$,
    $b$  if p_kind = 'remove' then
    insert into private.business_backup_rows(backup_id, tbl, row)
      select b, 'public.shops', to_jsonb(s) from public.shops s where s.id = p_shop;
  end if;
  update private.business_backups set
    row_count =$b$);
  if out = src then raise exception 'backup_business changed; review the recover migration'; end if;
  execute out;
end $mig$;

-- Removing deletes one more row than the shop_id tables (the business itself): the removal check
-- and the count it returns include it.
do $mig$
declare src text; out text;
begin
  src := pg_get_functiondef('public.console_remove_business(uuid,text)'::regprocedure);
  out := replace(src,
    $a$  if total <> (select row_count from private.business_backups where id = b) then$a$,
    $b$  if total + 1 <> (select row_count from private.business_backups where id = b) then$b$);
  out := replace(out,
    $a$  return jsonb_build_object('backup', b, 'rows', total);$a$,
    $b$  return jsonb_build_object('backup', b, 'rows', total + 1);$b$);
  if strpos(out, 'total + 1 <>') = 0 or strpos(out, '''rows'', total + 1)') = 0 then
    raise exception 'console_remove_business changed; review the recover migration';
  end if;
  execute out;
end $mig$;

-- 2. Recover.
create or replace function public.console_recover_business(p_backup uuid, p_name text, p_reason text)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare saved private.business_backups%rowtype; shop uuid; own jsonb; t record; n integer; total integer := 0;
  expected integer; cols text;
begin
  perform private.require_console(true);
  select * into saved from private.business_backups where id = p_backup for update;
  if not found or saved.kind <> 'remove' or saved.shop_id is not null then
    raise exception 'This backup is not of a removed business.';
  end if;
  if btrim(coalesce(p_name, '')) <> btrim(saved.shop_name) then
    raise exception 'Type the business name exactly to bring it back.';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for bringing this business back.'; end if;
  -- Its id: the business's own row (newer backups), else the business every record belongs to.
  select row into own from private.business_backup_rows where backup_id = p_backup and tbl = 'public.shops' limit 1;
  shop := coalesce((own->>'id')::uuid,
    (select (row->>'shop_id')::uuid from private.business_backup_rows
      where backup_id = p_backup and row ? 'shop_id' and tbl <> 'public.shops' limit 1));
  if shop is null then raise exception 'This backup has no records to bring back.'; end if;
  if exists (select 1 from public.shops where id = shop) then raise exception 'This business is already back.'; end if;

  set local session_replication_role = replica;
  insert into public.shops(id, name, currency, created_at)
  values (shop, saved.shop_name, coalesce(own->>'currency', 'NGN'), coalesce((own->>'created_at')::timestamptz, now()));
  -- Every table's rows go back together; columns added since take their defaults; a table removed
  -- since is skipped. The removal itself is not brought back.
  for t in select distinct r.tbl, split_part(r.tbl, '.', 1) s, split_part(r.tbl, '.', 2) tb
             from private.business_backup_rows r
            where r.backup_id = p_backup and r.tbl not in ('public.shops', 'private.business_removals') loop
    if to_regclass(t.tbl) is null then continue; end if;
    select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position) into cols
      from information_schema.columns c
     where c.table_schema = t.s and c.table_name = t.tb and c.is_generated = 'NEVER'
       and coalesce(c.identity_generation, '') <> 'ALWAYS'
       and exists (select 1 from private.business_backup_rows r
                    where r.backup_id = p_backup and r.tbl = t.tbl and r.row ? c.column_name limit 1);
    execute format('insert into %I.%I (%s) select %s from jsonb_populate_recordset(null::%I.%I,
        (select jsonb_agg(r.row) from private.business_backup_rows r where r.backup_id = $1 and r.tbl = $2))',
      t.s, t.tb, cols, cols, t.s, t.tb) using p_backup, t.tbl;
    get diagnostics n = row_count;
    total := total + n;
  end loop;
  set local session_replication_role = origin;
  expected := (select count(*) from private.business_backup_rows r where r.backup_id = p_backup
    and r.tbl not in ('public.shops', 'private.business_removals') and to_regclass(r.tbl) is not null);
  if total <> expected then
    raise exception 'Recovery stopped: % of % records could be put back.', total, expected;
  end if;
  update private.business_backups set shop_id = shop where id = p_backup;
  insert into private.ledger_resets(shop_id, changed) values (shop, pg_current_xact_id())
    on conflict (shop_id) do update set changed = excluded.changed;
  perform private.console_log(shop, 'business.recovered', jsonb_build_object('backup', p_backup,
    'removedAt', saved.made_at, 'rows', total), btrim(p_reason));
  -- rows: what the business had when removed, counted as the removal counted it.
  return jsonb_build_object('shop', shop, 'rows', total + (case when own is null then 0 else 1 end)
    + (select count(*) from private.business_backup_rows where backup_id = p_backup and tbl = 'private.business_removals'));
end $f$;
revoke all on function public.console_recover_business(uuid,text,text) from public, anon;
grant execute on function public.console_recover_business(uuid,text,text) to authenticated;
