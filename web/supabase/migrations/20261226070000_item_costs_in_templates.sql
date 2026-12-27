-- Codex's review of PR #349 (26 Dec 2026): item costs in pricing templates, by their method.
-- The app's item-cost.mjs templateCost, pricing-templates.mjs priceTemplate and services.mjs match this.
-- 1. An item costed by its material only brings its material's cost into a template (it counted as 0).
-- 2. A cost that is not known still counts as 0, so prices can be worked out and sales go on, and its
--    reference says unknown: true: the job's profit is incomplete. A chosen item with nothing known has
--    no reference, exactly as before.
-- 3. A cost needs no formula name, and a templates-only item may be costed by its material.
-- 4. A formula name that an active template uses can't be changed or removed.

-- A material's cost in naira (12 places), or null when it is not known.
create or replace function private.tpl_material_cost(p_shop uuid, p_material uuid) returns numeric
language sql stable set search_path='' as $$
 select coalesce(
  (select private.tpl_div(m.cost_price, 100) from public.materials m where m.shop_id=p_shop and m.id=p_material and m.cost_price is not null),
  (select private.tpl_div((s.costing->>'amount')::numeric/100,(s.costing->>'per')::numeric) from public.services s
    where s.shop_id=p_shop and s.material_id=p_material and not s.archived and s.costing ? 'amount' and not s.costing ? 'basis'
      and exists (select 1 from public.materials m where m.shop_id=p_shop and m.id=p_material and not m.own_cost_only)
    order by s.created_at, s.id limit 1)) $$;
revoke all on function private.tpl_material_cost(uuid, uuid) from public, anon;
grant execute on function private.tpl_material_cost(uuid, uuid) to authenticated;
create or replace function private.tpl_material_rate(p_shop uuid, p_material uuid) returns numeric
language sql stable set search_path='' as $$ select coalesce(private.tpl_material_cost(p_shop, p_material), 0) $$;

-- An item's cost for a formula. p_name: the value that uses it, for an item without a formula name.
create or replace function private.tpl_ref(p_shop uuid, svc public.services, p_name text) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('serviceId',svc.id,'key',coalesce(svc.costing->>'key',p_name),'name',svc.description,'version',svc.version,
  'unit',coalesce((select m.measurement_unit from public.materials m where m.shop_id=p_shop and m.id=svc.material_id),'item'),
  'rate',private.tpl_text(
    case when svc.costing ? 'amount' then private.tpl_div((svc.costing->>'amount')::numeric/100,(svc.costing->>'per')::numeric) else 0 end
    + case when svc.costing ? 'amount' and not svc.costing ? 'basis' then 0 else coalesce(x.mat,0) end))
  ||case when svc.costing ? 'amount' then jsonb_build_object('amount',svc.costing->'amount','per',svc.costing->'per')
     else jsonb_build_object('basis','material') end
  ||case when svc.costing ? 'unit' then jsonb_build_object('purchaseUnit',svc.costing->'unit') else '{}'::jsonb end
  ||case when svc.costing->>'basis'='own' then jsonb_build_object('basis','own','materialRate',private.tpl_text(coalesce(x.mat,0))) else '{}'::jsonb end
  ||case when x.mat is null and (not coalesce(svc.costing ? 'amount',false)
       or (svc.costing ? 'basis' and (svc.material_id is not null or cardinality(svc.material_options)>0)))
     then jsonb_build_object('unknown',true) else '{}'::jsonb end
 from (select private.tpl_material_cost(p_shop, svc.material_id) mat) x $$;
create or replace function private.tpl_ref(p_shop uuid, svc public.services) returns jsonb
language sql stable set search_path='' as $$ select private.tpl_ref(p_shop, svc, null::text) $$;
revoke all on function private.tpl_ref(uuid, public.services, text) from public, anon;
grant execute on function private.tpl_ref(uuid, public.services, text) to authenticated;

do $mig$
declare src text; out text;
begin
  src := (select pg_get_functiondef(p.oid) from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname = 'tpl_price');
  -- A chosen item: any known cost counts; with nothing known, 0 and no reference.
  out := replace(src,
    $a$if svc.costing ? 'amount' then refs:=refs||jsonb_build_object(svc.costing->>'key',private.tpl_ref(p_shop,svc));end if;$a$,
    $b$nm:=coalesce(svc.costing->>'key',v->>'key'||'_rate');
  if coalesce(svc.costing ? 'amount',false) or private.tpl_material_cost(p_shop,svc.material_id) is not null then refs:=refs||jsonb_build_object(nm,private.tpl_ref(p_shop,svc,nm));end if;$b$);
  out := replace(out,
    $a$case when svc.costing ? 'amount' then refs->(svc.costing->>'key')->'rate' else '"0"'::jsonb end$a$,
    $b$case when coalesce(svc.costing ? 'amount',false) or private.tpl_material_cost(p_shop,svc.material_id) is not null then refs->nm->'rate' else '"0"'::jsonb end$b$);
  -- A cost named in a formula: refused only when there is nothing to go on (no cost and no material).
  out := replace(out,
    $a$if not svc.costing ? 'amount' then raise exception '% has no template cost.$a$,
    $b$if not svc.costing ? 'amount' and svc.material_id is null then raise exception '% has no template cost.$b$);
  if strpos(out, 'nm:=coalesce(svc.costing') = 0 or strpos(out, 'then refs->nm->''rate'' else ''"0"''') = 0
     or strpos(out, 'and svc.material_id is null then raise') = 0 then
    raise exception 'tpl_price changed; review the item costs migration';
  end if;
  execute out;
end $mig$;

-- A cost without a formula name: amount and quantity, and no key.
create or replace function private.valid_costing(c jsonb) returns boolean
language sql immutable set search_path='' as $$
 select c is null or c='null'::jsonb or coalesce((
  jsonb_typeof(c)='object'
  and not exists(select 1 from jsonb_object_keys(c) k where k not in ('key','amount','per','unit','basis'))
  and (c ? 'key' or c ? 'amount')
  and (not c ? 'key' or (jsonb_typeof(c->'key')='string' and c->>'key' ~ '^[a-z][a-z0-9_]{0,39}$' and c->>'key' !~ '_price$'
   and c->>'key' not in ('quantity','ceiling','floor','roundup','round','sum','abs','min','max','if')))
  and (not c ? 'amount' or (jsonb_typeof(c->'amount')='number' and (c->>'amount')::numeric between 0 and 100000000000 and (c->>'amount')::numeric=trunc((c->>'amount')::numeric)
   and jsonb_typeof(c->'per')='number' and (c->>'per')::numeric>0 and (c->>'per')::numeric<=1000000 and (c->>'per')::numeric=round((c->>'per')::numeric,3)))
  and (c ? 'amount' or not (c ? 'per' or c ? 'unit' or c ? 'basis'))
  and (not c ? 'basis' or c->'basis'='"own"'::jsonb)
  and (not c ? 'unit' or (jsonb_typeof(c->'unit')='string' and length(c->>'unit') between 1 and 40 and c->>'unit'=btrim(c->>'unit') and c->>'unit' !~ '[\x00-\x1f\x7f]'))
 ),false) $$;

-- The active templates (the business's, and each branch's own) whose formulas use a formula name.
create or replace function private.formula_name_uses(p_shop uuid, p_key text) returns text
language sql stable security definer set search_path='' as $$
 select string_agg(distinct t->>'name', ', ')
 from public.business_settings b
 cross join lateral (
   select jsonb_array_elements(case when jsonb_typeof(b.settings->'pricing'->'templates')='array' then b.settings->'pricing'->'templates' else '[]' end) t
   union all
   select jsonb_array_elements(case when jsonb_typeof(o.value->'pricing'->'pricing'->'templates')='array' then o.value->'pricing'->'pricing'->'templates' else '[]' end)
   from jsonb_each(case when jsonb_typeof(b.settings->'branchSettings')='object' then b.settings->'branchSettings' else '{}' end) o
 ) x
 where b.shop_id=p_shop and coalesce(t->>'archived','false')<>'true'
   and exists (select 1 from (select jsonb_array_elements(coalesce(t->'computed','[]')||coalesce(t->'expenses','[]')) f) y
     where private.tpl_names(f->'expression') && array[p_key, p_key||'_price']) $$;
revoke all on function private.formula_name_uses(uuid, text) from public, anon;
grant execute on function private.formula_name_uses(uuid, text) to authenticated;

do $mig$
declare src text; out text;
begin
  src := pg_get_functiondef('public.apply_service_event(uuid,jsonb)'::regprocedure);
  out := replace(src,
    $a$if coalesce((v_data->>'private')::boolean,false) and not coalesce(v_data->'costing' ? 'amount',false) then$a$,
    $b$if v_service_exists and v_data ? 'costing' and v_service.costing->>'key' is distinct from v_data->'costing'->>'key' and v_service.costing ? 'key'
       and private.formula_name_uses(p_shop, v_service.costing->>'key') is not null then
      raise exception 'The formula name "%" is used by %. Change the formulas there first.', v_service.costing->>'key', private.formula_name_uses(p_shop, v_service.costing->>'key') using errcode='PT409';
    end if;
    if coalesce((v_data->>'private')::boolean,false) and not coalesce(v_data->'costing' ? 'amount',false) and nullif(v_data->>'materialId','') is null then$b$);
  if out = src then raise exception 'apply_service_event changed; review the item costs migration'; end if;
  execute out;
end $mig$;
