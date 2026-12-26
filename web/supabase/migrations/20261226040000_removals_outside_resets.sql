-- Audit 26 Dec 2026, K1: a scheduled removal is console business, not business data.
-- 1. reset_keeps lists private.business_removals, so reset and restore leave it alone and backups no
--    longer copy it.
-- 2. A restore puts back only tables that are business data now: rows of a table that is no longer
--    (such as a removal copied by an older backup) are left out, and the count check counts only the
--    rows it puts back. Tables removed since are still skipped.
create or replace function private.reset_keeps() returns text[]
language sql immutable set search_path to '' as $f$
  select array['public.shop_members', 'public.business_accounts', 'private.business_registrations',
    'private.registration_mail', 'private.print_signing_keys', 'public.devices', 'public.device_problems',
    'public.notices', 'private.ledger_resets', 'public.console_actions', 'public.subscriptions',
    'public.subscription_payments', 'private.page_limits', 'private.member_pins', 'private.staff_login_failures',
    'private.business_backups', 'private.business_removals']
$f$;

do $mig$
declare src text; out text;
begin
  src := pg_get_functiondef('public.console_restore_business(uuid,uuid,text,text)'::regprocedure);
  out := replace(src,
    $a$             from private.business_backup_rows r where r.backup_id = p_backup loop$a$,
    $b$             from private.business_backup_rows r where r.backup_id = p_backup
              and r.tbl in (select b.s || '.' || b.t from private.business_tables() b) loop$b$);
  out := replace(out,
    $a$  if total <> saved.row_count then
    raise exception 'Restore stopped: % of % records could be put back.', total, saved.row_count;$a$,
    $b$  n := (select count(*) from private.business_backup_rows r where r.backup_id = p_backup
         and to_regclass(r.tbl) is not null and r.tbl in (select b.s || '.' || b.t from private.business_tables() b));
  if total <> n then
    raise exception 'Restore stopped: % of % records could be put back.', total, n;$b$);
  if strpos(out, 'r.tbl in (select b.s') = 0 or strpos(out, 'if total <> n then') = 0 then
    raise exception 'console_restore_business changed; review the removals migration';
  end if;
  execute out;
end $mig$;
