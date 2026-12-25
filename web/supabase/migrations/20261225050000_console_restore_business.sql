-- Console audit C-18 (issue #320): restore a business from one of its server backups.
--
-- Console owners only, with the business name typed and a reason. What the business holds now is
-- backed up first (so a restore can itself be undone), then replaced by the backup's records. People,
-- devices, plan and console history are not part of a backup and stay as they are. Every device
-- downloads the restored business on its next sync.

alter table private.business_backups drop constraint if exists business_backups_kind_check;
alter table private.business_backups add constraint business_backups_kind_check
  check (kind in ('reset', 'manual', 'restore'));

create or replace function public.console_restore_business(p_shop uuid, p_backup uuid, p_name text, p_reason text)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare shop_name text; saved private.business_backups%rowtype; before uuid; t record; n integer; total integer := 0;
  cols text;
begin
  perform private.require_console(true);
  select name into shop_name from public.shops where id = p_shop for update;
  if shop_name is null then raise exception 'Business not found.'; end if;
  if btrim(coalesce(p_name, '')) <> btrim(shop_name) then raise exception 'Type the business name exactly to restore it.'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for restoring this business.'; end if;
  select * into saved from private.business_backups where id = p_backup and shop_id = p_shop;
  if not found then raise exception 'Backup not found for this business.'; end if;

  before := private.backup_business(p_shop, 'restore', 'Before restoring the backup of '
    || to_char(saved.made_at at time zone 'Africa/Lagos', 'DD Mon YYYY HH24:MI') || ': ' || btrim(p_reason));
  set local session_replication_role = replica;
  for t in select * from private.business_tables() loop
    execute format('delete from %I.%I where shop_id = $1', t.s, t.t) using p_shop;
  end loop;
  -- Each table's rows go back together. Only columns that still exist and are in the backup are
  -- written; columns added since take their defaults. A table removed since is skipped.
  for t in select distinct r.tbl, split_part(r.tbl, '.', 1) s, split_part(r.tbl, '.', 2) tb
             from private.business_backup_rows r where r.backup_id = p_backup loop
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
  if total <> saved.row_count then
    raise exception 'Restore stopped: % of % records could be put back.', total, saved.row_count;
  end if;
  insert into private.ledger_resets(shop_id, changed) values (p_shop, pg_current_xact_id())
    on conflict (shop_id) do update set changed = excluded.changed;
  perform private.console_log(p_shop, 'business.restored', jsonb_build_object('backup', p_backup,
    'madeAt', saved.made_at, 'rows', total, 'before', before), btrim(p_reason));
  return jsonb_build_object('rows', total, 'before', before);
end $f$;

revoke all on function public.console_restore_business(uuid,uuid,text,text) from public, anon;
grant execute on function public.console_restore_business(uuid,uuid,text,text) to authenticated;
