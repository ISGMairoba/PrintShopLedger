-- Audit 26 Dec 2026, C2, with the owner's decisions of 02:59 and Codex's review of PR #349
-- (plans/audit-26-dec-2026.md): borrowing a material's cost from an item is kept only for existing
-- materials that have no cost price of their own.
-- * materials.own_cost_only: the material never borrows its cost. Set for every existing material that
--   already has a cost price, for every new material, and for good the first time a material gets a cost
--   price (it never borrows again, even if that is cleared later). Existing materials without one keep
--   borrowing, so today's figures don't move.
-- * Downloads send ownCostOnly: true (only when true).
-- * Everything that borrows (job cost stamps, template material rates, stock valuation) skips such
--   materials, and never takes an item's additional cost (basis 'own') for a material's cost.
-- * A cost price keeps up to 10 decimal places of a kobo, so a bulk price (₦5,000 for 1,500) keeps its
--   fraction.
-- The app's item-cost.mjs and materials.mjs do the same.

-- The column's default is false so that restoring a backup taken before this change (whose materials
-- don't have the column, with triggers off) keeps those materials borrowing; the trigger below marks
-- every material really created from now on.
alter table public.materials add column if not exists own_cost_only boolean not null default false;
alter table public.materials alter column own_cost_only set default false;

create or replace function private.material_own_cost_only() returns trigger
language plpgsql set search_path to '' as $f$
begin
  if tg_op = 'INSERT' then new.own_cost_only := true;
  elsif new.cost_price is not null or old.cost_price is not null or old.own_cost_only then new.own_cost_only := true;
  end if;
  return new;
end $f$;
revoke all on function private.material_own_cost_only() from public, anon, authenticated;
drop trigger if exists material_own_cost_only on public.materials;
create trigger material_own_cost_only before insert or update on public.materials
  for each row execute function private.material_own_cost_only();

-- Existing materials that already have a cost price of their own.
-- This metadata backfill reuses the previous last_event_id. Recording it as a
-- stock change would duplicate that event. Hold the table lock through both
-- trigger changes and the update so concurrent stock writes remain audited.
do $backfill$
begin
  alter table public.materials disable trigger material_change_history;
  update public.materials set own_cost_only = true where cost_price is not null and not own_cost_only;
  alter table public.materials enable trigger material_change_history;
end $backfill$;

do $mig$
declare fn text; src text; out text;
begin
  foreach fn in array array['public.get_ledger(uuid)', 'public.get_ledger_changes(uuid,text,boolean)'] loop
    src := pg_get_functiondef(fn::regprocedure);
    out := replace(src,
      $a$case when cost_price is not null then jsonb_build_object('costPrice', cost_price) else '{}'::jsonb end$a$,
      $b$case when cost_price is not null then jsonb_build_object('costPrice', cost_price) else '{}'::jsonb end
        || case when own_cost_only then jsonb_build_object('ownCostOnly', true) else '{}'::jsonb end$b$);
    if out = src then raise exception '% changed; review the own cost only migration', fn; end if;
    execute out;
  end loop;

  -- Job cost stamps: a material borrows only when it may.
  src := pg_get_functiondef('private.cost_rates_for(uuid,jsonb)'::regprocedure);
  out := replace(src, $a$    if r is null then$a$,
    $b$    if r is null and exists (select 1 from public.materials x where x.shop_id = p_shop and x.id = m::uuid and not x.own_cost_only) then$b$);
  if out = src then raise exception 'cost_rates_for changed; review the own cost only migration'; end if;
  execute out;

  -- Stock valuation's starting estimate: the same rule. Which item a material borrows from stays as it is.
  src := pg_get_functiondef('private.material_estimate(uuid,uuid)'::regprocedure);
  out := replace(src, $a$        and jsonb_typeof(s.costing->'amount') = 'number'$a$,
    $b$        and jsonb_typeof(s.costing->'amount') = 'number' and not s.costing ? 'basis'
        and exists (select 1 from public.materials x where x.shop_id = p_shop and x.id = p_material and not x.own_cost_only)$b$);
  if out = src then raise exception 'material_estimate changed; review the own cost only migration'; end if;
  execute out;

  -- Cost prices keep their fraction.
  src := pg_get_functiondef('public.apply_material_event(uuid,jsonb)'::regprocedure);
  out := replace(src, $a$(v_data ->> 'costPrice')::numeric <> round((v_data ->> 'costPrice')::numeric, 2)$a$,
    $b$(v_data ->> 'costPrice')::numeric <> round((v_data ->> 'costPrice')::numeric, 10)$b$);
  if out = src then raise exception 'apply_material_event changed; review the own cost only migration'; end if;
  execute out;
end $mig$;
