-- When someone's access shrinks, what their devices already hold is out of date. A change of rank, of
-- branches or of branch access already makes every device of the business download a whole new copy
-- (private.mark_ledger_reset); a change of the money permissions did not. Now it does, for the business
-- and for a branch's own setting. Must be live before any download leaves costs out.
create or replace function private.reset_on_money_permissions() returns trigger
language plpgsql security definer set search_path = '' as $f$
begin
  if private.money_permissions(old.settings) is distinct from private.money_permissions(new.settings) then
    insert into private.ledger_resets as r (shop_id, changed) values (new.shop_id, pg_current_xact_id())
      on conflict (shop_id) do update set changed = excluded.changed where r.changed < excluded.changed;
  end if;
  return null;
end $f$;
revoke all on function private.reset_on_money_permissions() from public, anon, authenticated;
drop trigger if exists reset_on_money_permissions on public.business_settings;
create trigger reset_on_money_permissions after update of settings on public.business_settings
  for each row execute function private.reset_on_money_permissions();
