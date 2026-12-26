-- Audit 26 Dec 2026, C2, with the owner's decisions of 02:59 (plans/audit-26-dec-2026.md):
-- borrowing a material's cost from an item is kept only for existing materials.
-- * materials.own_cost_only: the material never borrows its cost. False for every material that
--   exists now (today's figures don't move); true for every new one; and set for good the first time
--   a material gets a cost price of its own (it never borrows again, even if that is cleared later).
-- * Downloads send ownCostOnly: true (only when true, so existing records are unchanged).
-- * The two places that borrow (job cost stamps, template material rates) skip such materials.
-- The app's item-cost.mjs and materials.mjs do the same.

alter table public.materials add column if not exists own_cost_only boolean not null default false;
alter table public.materials alter column own_cost_only set default true;

create or replace function private.material_own_cost_only() returns trigger
language plpgsql set search_path to '' as $f$
begin
  if new.cost_price is not null then new.own_cost_only := true; end if;
  if tg_op = 'UPDATE' and old.own_cost_only then new.own_cost_only := true; end if;
  return new;
end $f$;
revoke all on function private.material_own_cost_only() from public, anon, authenticated;
drop trigger if exists material_own_cost_only on public.materials;
create trigger material_own_cost_only before insert or update on public.materials
  for each row execute function private.material_own_cost_only();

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
end $mig$;

-- Template material rates: the same rule (only own-part items use them).
create or replace function private.tpl_material_rate(p_shop uuid, p_material uuid) returns numeric
language sql stable set search_path='' as $$
 select coalesce(
  (select private.tpl_div(m.cost_price, 100) from public.materials m where m.shop_id=p_shop and m.id=p_material and m.cost_price is not null),
  (select private.tpl_div((s.costing->>'amount')::numeric/100,(s.costing->>'per')::numeric) from public.services s
    where s.shop_id=p_shop and s.material_id=p_material and not s.archived and s.costing ? 'amount' and not s.costing ? 'basis'
      and exists (select 1 from public.materials m where m.shop_id=p_shop and m.id=p_material and not m.own_cost_only)
    order by s.created_at, s.id limit 1),
  0) $$;
