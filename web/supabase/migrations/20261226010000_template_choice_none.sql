-- Pricing templates, "Choice of items" (owner, 26 Dec 2026):
-- 1. An option can be "none" (no serviceId), e.g. No lamination: its _rate is 0 and it takes nothing from stock.
-- 2. An item without a cost can be a choice: its _rate is 0 (the template editor warns that profit will look higher).
-- The app's pricing (pricing-templates.mjs) does exactly the same.
do $mig$
declare fn text; src text; out text;
begin
  foreach fn in array array['private.check_one_template', 'private.check_pricing_templates'] loop
    select pg_get_functiondef(p.oid) into src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname || '.' || p.proname = fn;
    out := replace(src, $a$(v->>'kind'='material' and ((o->>'serviceId')::uuid is null))$a$,
      $b$(v->>'kind'='material' and o ? 'serviceId' and (o->>'serviceId')::uuid is null)$b$);
    if out = src then raise exception '% changed; review the template choice migration', fn; end if;
    execute out;
  end loop;

  select pg_get_functiondef(p.oid) into src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'private' and p.proname = 'tpl_price';
  out := replace(src,
    $a$select * into svc from public.services where shop_id=p_shop and id=(o->>'serviceId')::uuid and not archived and costing ? 'amount';$a$,
    $b$if not o ? 'serviceId' then vals:=vals||jsonb_build_object(v->>'key'||'_rate','0');tnames:=array_append(tnames,v->>'key'||'_rate');continue;end if;
  select * into svc from public.services where shop_id=p_shop and id=(o->>'serviceId')::uuid and not archived;$b$);
  out := replace(out,
    $a$refs:=refs||jsonb_build_object(svc.costing->>'key',private.tpl_ref(p_shop,svc));$a$,
    $b$if svc.costing ? 'amount' then refs:=refs||jsonb_build_object(svc.costing->>'key',private.tpl_ref(p_shop,svc));end if;$b$);
  out := replace(out,
    $a$vals:=vals||jsonb_build_object(v->>'key'||'_rate',refs->(svc.costing->>'key')->'rate');$a$,
    $b$vals:=vals||jsonb_build_object(v->>'key'||'_rate',case when svc.costing ? 'amount' then refs->(svc.costing->>'key')->'rate' else '"0"'::jsonb end);$b$);
  out := replace(out,
    $a$if f->'stock' ? 'variable' then select * into svc$a$,
    $b$if f->'stock' ? 'variable' then if not selected ? (f->'stock'->>'variable') then continue;end if;select * into svc$b$);
  if strpos(out, 'if not selected ?') = 0 or strpos(out, 'else ''"0"''::jsonb end') = 0
     or strpos(out, 'if not o ? ''serviceId''') = 0 or strpos(out, 'if svc.costing ? ''amount'' then refs') = 0 then
    raise exception 'tpl_price changed; review the template choice migration';
  end if;
  execute out;
end $mig$;
