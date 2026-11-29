-- Custom (build a price), plans/custom-service.md: a one-time template built for one job at a sale
-- or quotation. Marked custom: true, it is not one of the saved templates; the job (or quotation)
-- keeps it in its snapshot. The server checks it like a saved template, prices it from the copy and
-- checks the price matches; only the rank set (pricing.customRank, Admins and above) may build one,
-- and anyone may turn a quotation that has it into an order.
do $patch$
declare d text; body text; n text;
begin
  -- 1. The checks on one template, taken from the saved-templates check so both stay the same.
  d := pg_get_functiondef('private.check_pricing_templates()'::regprocedure);
  body := substring(d from '(?s)for t in select value from jsonb_array_elements\(p->''templates''\) loop(.*)\s+end loop;\s+return new;');
  if body is null or position('Invalid template pricing' in body) = 0 or position('Template needs a quantity' in body) = 0 then
    raise exception 'custom_price: template checks not found';
  end if;
  execute format($f$create or replace function private.check_one_template(t jsonb) returns void
    language plpgsql security definer set search_path to ''
    as $body$
    declare v jsonb;o jsonb;f jsonb;keys text[];ids text[]:='{}';materials text[];formulas text[];done text[];left_over text[];progress boolean;nm text;pr jsonb;
     num numeric;lo numeric;hi numeric;
    begin
    %s
    end $body$;$f$, body);

  -- 2. Pricing a snapshot: a custom price uses its own template.
  d := pg_get_functiondef('private.price_template_snapshot(uuid,jsonb,numeric,boolean)'::regprocedure);
  n := regexp_replace(d,
    '(\s)(select\s+value\s+into\s+t\s+from\s+jsonb_array_elements\(coalesce\(pricing->''templates'',''\[\]''\)\)\s+where\s+value->>''id''=snapshot->''template''->>''id''\s+and\s+value->''archived''=''false''::jsonb;\s*if\s+not\s+found\s+or\s+pricing->''enabled''\s+is\s+distinct\s+from\s+''true''::jsonb\s+or\s+t\s+is\s+distinct\s+from\s+snapshot->''template''\s+then\s+raise\s+exception\s+''Pricing template changed or is unavailable\. Review checkout\.''\s+using\s+errcode=''PT409'';\s*end\s+if;)',
    E'\\1if snapshot->''template''->''custom'' = ''true''::jsonb then\n  -- A custom price (one-time template): built by the rank allowed, or kept in a quotation.\n  t := snapshot->''template'';\n  if pricing->''enabled'' is distinct from ''true''::jsonb then raise exception ''Pricing templates are switched off. Review checkout.'' using errcode=''PT409''; end if;\n  if t->''archived'' is distinct from ''false''::jsonb or exists(select 1 from jsonb_array_elements(coalesce(pricing->''templates'',''[]'')) x where x.value->>''id'' = t->>''id'') then raise exception ''Invalid custom price''; end if;\n  if coalesce((select m.access_level from public.shop_members m where m.shop_id = p_shop and m.user_id = auth.uid() and not m.archived), 0) < coalesce((pricing->>''customRank'')::int, 2)\n     and not exists(select 1 from public.quotations q, jsonb_array_elements(coalesce(q.data->''lines'', ''[]'')) l where q.shop_id = p_shop and l.value->''templateSnapshot''->''template'' = t) then\n    raise exception ''Your role cannot build a custom price. Ask an Admin.'' using errcode=''PT409'';\n  end if;\n  perform private.check_one_template(t);\n else\n \\2\n end if;');
  if n = d then raise exception 'custom_price: template lookup not found'; end if;
  execute n;
end $patch$;
