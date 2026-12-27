-- An item's cost on top of its material (owner, 26 Dec 2026; the app's item-cost.mjs):
-- services.costing.basis = 'own' means the amount is the item's own part (printing, labour…), and its
-- estimated cost is that plus its material's cost. No basis = the amount is the whole cost, as before.
-- 1. valid_costing accepts basis 'own' (with an amount).
-- 2. cost_rates_for stamps serviceBasis on jobs sold with an own-part cost, and a material's cost never
--    comes from an own-part cost.
-- 3. tpl_ref: in pricing templates an own-part item's rate includes its material's rate.

create or replace function private.valid_costing(c jsonb) returns boolean
language sql immutable set search_path='' as $$
 select c is null or c='null'::jsonb or coalesce((
  jsonb_typeof(c)='object'
  and not exists(select 1 from jsonb_object_keys(c) k where k not in ('key','amount','per','unit','basis'))
  and jsonb_typeof(c->'key')='string' and c->>'key' ~ '^[a-z][a-z0-9_]{0,39}$' and c->>'key' !~ '_price$'
  and c->>'key' not in ('quantity','ceiling','floor','roundup','round','sum','abs','min','max','if')
  and (not c ? 'amount' or (jsonb_typeof(c->'amount')='number' and (c->>'amount')::numeric between 0 and 100000000000 and (c->>'amount')::numeric=trunc((c->>'amount')::numeric)
   and jsonb_typeof(c->'per')='number' and (c->>'per')::numeric>0 and (c->>'per')::numeric<=1000000 and (c->>'per')::numeric=round((c->>'per')::numeric,3)))
  and (c ? 'amount' or not (c ? 'per' or c ? 'unit' or c ? 'basis'))
  and (not c ? 'basis' or c->'basis'='"own"'::jsonb)
  and (not c ? 'unit' or (jsonb_typeof(c->'unit')='string' and length(c->>'unit') between 1 and 40 and c->>'unit'=btrim(c->>'unit') and c->>'unit' !~ '[\x00-\x1f\x7f]'))
 ),false) $$;
revoke all on function private.valid_costing(jsonb) from public,anon,authenticated;

-- A material's cost in naira (12 places): its cost price, else the oldest active whole cost on it; 0 when none.
create or replace function private.tpl_material_rate(p_shop uuid, p_material uuid) returns numeric
language sql stable set search_path='' as $$
 select coalesce(
  (select private.tpl_div(m.cost_price, 100) from public.materials m where m.shop_id=p_shop and m.id=p_material and m.cost_price is not null),
  (select private.tpl_div((s.costing->>'amount')::numeric/100,(s.costing->>'per')::numeric) from public.services s
    where s.shop_id=p_shop and s.material_id=p_material and not s.archived and s.costing ? 'amount' and not s.costing ? 'basis'
    order by s.created_at, s.id limit 1),
  0) $$;
revoke all on function private.tpl_material_rate(uuid, uuid) from public, anon;
grant execute on function private.tpl_material_rate(uuid, uuid) to authenticated;

create or replace function private.tpl_ref(p_shop uuid, svc public.services) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('serviceId',svc.id,'key',svc.costing->>'key','name',svc.description,'version',svc.version,
  'amount',svc.costing->'amount','per',svc.costing->'per','unit',coalesce((select m.measurement_unit from public.materials m where m.shop_id=p_shop and m.id=svc.material_id),'item'),
  'rate',private.tpl_text(private.tpl_div((svc.costing->>'amount')::numeric/100,(svc.costing->>'per')::numeric)
    + case when svc.costing->>'basis'='own' then private.tpl_material_rate(p_shop, svc.material_id) else 0 end))
  ||case when svc.costing ? 'unit' then jsonb_build_object('purchaseUnit',svc.costing->'unit') else '{}'::jsonb end
  ||case when svc.costing->>'basis'='own'
     then jsonb_build_object('basis','own','materialRate',private.tpl_text(private.tpl_material_rate(p_shop, svc.material_id)))
     else '{}'::jsonb end $$;

do $mig$
declare src text; out text;
begin
  select pg_get_functiondef(p.oid) into src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname = 'cost_rates_for';
  out := replace(src, $a$and not s.archived and s.costing->>'amount' is not null$a$,
    $b$and not s.archived and s.costing->>'amount' is not null and not s.costing ? 'basis'$b$);
  out := replace(out, $a$'at', now());$a$,
    $b$'at', now()) || case when cost ? 'basis' then jsonb_build_object('serviceBasis', cost->'basis') else '{}'::jsonb end;$b$);
  if strpos(out, 'not s.costing ? ''basis''') = 0 or strpos(out, 'serviceBasis') = 0 then
    raise exception 'cost_rates_for changed; review the item cost migration';
  end if;
  execute out;
end $mig$;
