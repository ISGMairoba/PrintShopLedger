-- Sync reliability (issue #320, section 2): a change sent again is accepted when it is already applied.
-- A device that loses the server's reply keeps the change and sends it again on its next sync. Each
-- change already returned early when its operation ID was recorded for the same person with the same
-- content, but only after checking the sender's access, rank, branch and the records it touches. When
-- someone's access or rank was lowered in between, the second send was refused although the change was
-- applied: the device kept it as unsent and stopped syncing everything queued after it.
-- Now the first thing each sync function does is that check (private.already_applied): the same person,
-- the same operation ID and the same content returns at once. Anything else goes through every check as
-- before, so a lowered rank or removed access still refuses work that was not applied.
create or replace function private.already_applied(p_shop uuid, p_event jsonb) returns boolean
language sql stable security definer set search_path to '' as $f$
  select auth.uid() is not null and exists(
    select 1 from public.ledger_events le
     where le.shop_id = p_shop
       and le.id = case when p_event->>'id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                        then (p_event->>'id')::uuid end
       and le.actor_id = auth.uid()
       and le.payload = p_event)
$f$;
revoke all on function private.already_applied(uuid, jsonb) from public, anon;
-- Some sync functions run as the signed-in person: it only answers for that person's own changes.
grant execute on function private.already_applied(uuid, jsonb) to authenticated;

do $patch$
declare f text; d text; n text;
begin
  foreach f in array array[
    'apply_checkout_event', 'apply_customer_called_as_event', 'apply_customer_event', 'apply_job_check_event',
    'apply_job_extra_materials_event', 'apply_job_handover_event', 'apply_job_hold_event',
    'apply_job_material_correction_event', 'apply_job_material_event', 'apply_job_status_event', 'apply_ledger_event',
    'apply_material_event', 'apply_operations_event', 'apply_partner_event', 'apply_quotation_event',
    'apply_reminder_event', 'apply_service_display_event', 'apply_service_event', 'apply_stock_count_event',
    'apply_team_event'] loop
    d := pg_get_functiondef(format('public.%I(uuid,jsonb)', f)::regprocedure);
    continue when position('already_applied' in d) > 0;
    n := regexp_replace(d, E'(\\n[ \\t]*begin)([ \\t]*\\r?\\n)',
      E'\\1\\2  -- Sent again after a lost reply: already applied for this person (issue #320).\n'
      || E'  if private.already_applied(p_shop, p_event) then return; end if;\n');
    if n = d then raise exception 'replay: % has no begin to patch', f; end if;
    execute n;
  end loop;

  -- Expenses: two SQL statements (page access, then the change), each skipped when already applied.
  d := pg_get_functiondef('public.apply_expense_event(uuid,jsonb)'::regprocedure);
  if position('already_applied' in d) = 0 then
    n := replace(replace(d,
      'select private.assert_event_pages(p_shop, p_event);',
      'select private.assert_event_pages(p_shop, p_event) where not private.already_applied(p_shop, p_event);'),
      'select private.apply_expense_event(p_shop, p_event);',
      'select private.apply_expense_event(p_shop, p_event) where not private.already_applied(p_shop, p_event);');
    if n = d or (length(n) - length(replace(n, 'already_applied', ''))) / length('already_applied') <> 2 then
      raise exception 'replay: apply_expense_event not found';
    end if;
    execute n;
  end if;
end $patch$;
