-- A missing row in a delta cannot distinguish removal from "unchanged".
-- Keep a bounded watermark per shop. No ledger data or deleted IDs are stored.
set local lock_timeout = '250ms';
create table private.ledger_resets (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  changed xid8 not null
);
revoke all on private.ledger_resets from public, anon, authenticated;
alter table private.ledger_resets enable row level security;

create function private.mark_ledger_reset() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Skip cascades from an already removed business. Multiple changes in one
  -- transaction share a mark. A late commit must never lower the watermark.
  insert into private.ledger_resets as r(shop_id,changed)
    select s.id, pg_current_xact_id() from public.shops s where s.id = old.shop_id
    on conflict (shop_id) do update set changed = excluded.changed where r.changed < excluded.changed;
  return null;
end $$;
revoke all on function private.mark_ledger_reset() from public, anon, authenticated;

create function private.needs_ledger_reset(business uuid, since_xid xid8) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_shop_member(business) and exists (
    select 1 from private.ledger_resets where shop_id = business and changed >= since_xid
  )
$$;
revoke all on function private.needs_ledger_reset(uuid,xid8) from public, anon;
grant execute on function private.needs_ledger_reset(uuid,xid8) to authenticated;

do $triggers$
declare t text;
begin
  foreach t in array array['services','materials','material_stock_changes','customers','jobs','payments',
    'checkout_records','drawer_closings','expenses','expense_changes','sale_adjustments','material_waste',
    'quotations','customer_reminders','business_operations_records','team_records','stock_records',
    'business_settings','shop_members'] loop
    execute format('create trigger reset_on_delete after delete on public.%I
      for each row execute function private.mark_ledger_reset()',t);
  end loop;
  foreach t in array array['material_stock_changes','customers','jobs','payments','checkout_records',
    'drawer_closings','expenses','sale_adjustments','material_waste','quotations','customer_reminders',
    'team_records','stock_records'] loop
    execute format('create trigger reset_on_move after update of branch_id on public.%I
      for each row when (old.branch_id is distinct from new.branch_id)
      execute function private.mark_ledger_reset()',t);
  end loop;
end $triggers$;

create trigger reset_on_links after update of linked_branches on public.customers
  for each row when (old.linked_branches is distinct from new.linked_branches)
  execute function private.mark_ledger_reset();
create trigger reset_on_rank after update of rank, access_level, archived on public.shop_members
  for each row when ((old.rank, old.access_level, old.archived) is distinct from
                     (new.rank, new.access_level, new.archived))
  execute function private.mark_ledger_reset();
create trigger reset_on_visibility after update of settings on public.business_settings
  for each row when (old.settings->'branches' is distinct from new.settings->'branches'
    or old.settings->'branchAccess' is distinct from new.settings->'branchAccess'
    or old.settings->'teamWork' is distinct from new.settings->'teamWork')
  execute function private.mark_ledger_reset();

create trigger reset_on_account_move after update of data on public.business_operations_records
  for each row when (old.collection='moneyAccounts' and
    old.data->>'branch' is distinct from new.data->>'branch')
  execute function private.mark_ledger_reset();
-- Keep #319's membership, subscription, branch and snapshot checks. A fresh
-- copy replaces the old view atomically using the existing full response.
do $patch$
declare
  d text := pg_get_functiondef('public.get_ledger_changes(uuid,text,boolean)'::regprocedure);
  anchor text := 'since_xid := p_since::xid8;';
begin
  if strpos(d,anchor)=0 then raise exception 'Ledger sync cursor assignment changed'; end if;
  execute replace(d,anchor,anchor || $guard$
  if since_xid is not null and private.needs_ledger_reset(p_shop, since_xid) then
    since_xid := null;
  end if;$guard$);
end $patch$;
