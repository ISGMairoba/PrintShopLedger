-- Rollback-only fixture. Codex's review of PR #349 (26 Dec 2026), on the server:
-- material-only items in templates, protection of materials that already have a cost price, exact
-- fractional costs, private items on a material, costs without a formula name, and formula names in use.
begin;
do $test$
declare owner uuid := gen_random_uuid(); shop uuid; ev uuid := gen_random_uuid();
  film uuid := gen_random_uuid(); bare uuid := gen_random_uuid(); old_priced uuid := gen_random_uuid(); lent uuid := gen_random_uuid();
  glossy uuid := gen_random_uuid(); matte uuid := gen_random_uuid(); own_unknown uuid := gen_random_uuid();
  t jsonb; r jsonb; msg text; v integer; made uuid := gen_random_uuid();
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Cost review');
  set local session_replication_role = replica;
  insert into public.materials(id, shop_id, name, measurement_unit, available, created_by, created_by_label, modified_by, modified_by_label, last_event_id, cost_price, own_cost_only) values
    (film, shop, 'Glossy film', 'sheet', 100, owner, 'O', owner, 'O', ev, 5000, true),
    (bare, shop, 'Matte film', 'sheet', 100, owner, 'O', owner, 'O', ev, null, true),
    (old_priced, shop, 'Old priced', 'sheet', 100, owner, 'O', owner, 'O', ev, 1000, false),
    (lent, shop, 'Lent', 'sheet', 100, owner, 'O', owner, 'O', ev, null, true);
  insert into public.services(id, shop_id, description, price, material_id, costing, created_by, created_by_label, modified_by, modified_by_label, last_event_id) values
    (glossy, shop, 'Glossy', 10000, film, null, owner, 'O', owner, 'O', ev),
    (matte, shop, 'Matte', 10000, bare, '{"key":"matte"}', owner, 'O', owner, 'O', ev),
    (own_unknown, shop, 'Matte and labour', 10000, bare, '{"key":"matte_labour","amount":700,"per":1,"basis":"own"}', owner, 'O', owner, 'O', ev),
    (gen_random_uuid(), shop, 'Lender', 10000, old_priced, '{"key":"lender","amount":2500,"per":1}', owner, 'O', owner, 'O', ev),
    (gen_random_uuid(), shop, 'Lender 2', 10000, lent, '{"key":"lender2","amount":2600,"per":1}', owner, 'O', owner, 'O', ev);
  set local session_replication_role = origin;

  t := jsonb_build_object('id', gen_random_uuid(), 'name', 'Cards', 'variables', jsonb_build_array(
      jsonb_build_object('key','quantity','label','Quantity','kind','number','unit','','default',10,'min',1,'max',1000,'integer',true),
      jsonb_build_object('key','lam','label','Lamination','kind','material','unit','','default',1,'min',1,'max',4,'integer',true,
        'options', jsonb_build_array(jsonb_build_object('value',1,'label','Glossy','serviceId',glossy),
          jsonb_build_object('value',2,'label','Matte','serviceId',matte),
          jsonb_build_object('value',3,'label','Matte and labour','serviceId',own_unknown),
          jsonb_build_object('value',4,'label','None')))),
    'computed', '[]'::jsonb,
    'expenses', jsonb_build_array(jsonb_build_object('key','lam_cost','label','Lamination',
      'expression', '{"op":"*","args":[{"op":"name","args":["quantity"]},{"op":"name","args":["lam_rate"]}]}'::jsonb)),
    'pricing', '{"method":"markup","rate":0,"floor":0,"maxDiscount":0,"rounding":1}'::jsonb);
  r := private.tpl_price(shop, t, '{"lam":1}', 10, null, false);
  if r->'price'->>'cost' <> '500' then raise exception 'Material cost only counted as 0: %', r->'price'; end if;
  if (r->'references'->0) ? 'unknown' then raise exception 'A known cost marked unknown'; end if;
  r := private.tpl_price(shop, t, '{"lam":2}', 10, null, false);
  if r->'price'->>'cost' <> '0' or jsonb_array_length(r->'references') <> 0 then raise exception 'Unknown choice: %', r; end if;
  r := private.tpl_price(shop, t, '{"lam":3}', 10, null, false);
  if r->'price'->>'cost' <> '70' or r->'references'->0->'unknown' is distinct from 'true'::jsonb then raise exception 'Own part on an unknown material: %', r; end if;
  -- Named directly, without a cost: the price is still worked out, and the reference says so.
  t := jsonb_set(t, '{expenses,0,expression}', '{"op":"name","args":["matte"]}');
  r := private.tpl_price(shop, t, '{"lam":4}', 10, null, false);
  if r->'price'->>'cost' <> '0' or r->'references'->0->'unknown' is distinct from 'true'::jsonb then raise exception 'Named unknown cost: %', r; end if;

  -- Stock valuation does not borrow for a protected material.
  if private.material_estimate(shop, lent) is not null then raise exception 'Valuation borrowed for a protected material'; end if;

  -- A material that had its own price before the change: clearing it does not bring borrowing back.
  set local role authenticated;
  perform public.apply_material_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'material.updated',
    'data', jsonb_build_object('id', old_priced, 'baseVersion', 1, 'name', 'Old priced', 'available', 100, 'measurementUnit', 'sheet',
      'requireSize', false, 'costPrice', null, 'modifiedBy', owner, 'modifiedByLabel', 'O', 'modifiedAt', now())));
  -- A bulk price keeps its fraction: ₦5,000 for 1,500 is 333.3333333333 kobo.
  perform public.apply_material_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'material.updated',
    'data', jsonb_build_object('id', film, 'baseVersion', 1, 'name', 'Glossy film', 'available', 100, 'measurementUnit', 'sheet',
      'requireSize', false, 'costPrice', 333.3333333333, 'modifiedBy', owner, 'modifiedByLabel', 'O', 'modifiedAt', now())));
  reset role;
  if private.material_estimate(shop, old_priced) is not null then raise exception 'Went back to borrowing'; end if;
  if (select round(cost_price * 150000) from public.materials where id = film) <> 50000000 then raise exception 'Bulk price lost its fraction'; end if;

  -- A private item can be Material cost only; a cost needs no formula name.
  set local role authenticated;
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.created',
    'data', jsonb_build_object('id', gen_random_uuid(), 'description', 'Private film', 'materialId', film, 'price', 0, 'private', true,
      'costing', '{"key":"private_film"}'::jsonb, 'modifiedBy', owner)));
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.created',
    'data', jsonb_build_object('id', made, 'description', 'Costed, not in templates', 'materialId', null, 'price', 1000,
      'costing', '{"amount":500,"per":1}'::jsonb, 'modifiedBy', owner)));
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.created',
    'data', jsonb_build_object('id', gen_random_uuid(), 'description', 'Another one', 'materialId', null, 'price', 1000,
      'costing', '{"amount":600,"per":1}'::jsonb, 'modifiedBy', owner)));
  reset role;
  t := jsonb_set(t, '{variables,1,options,0,serviceId}', to_jsonb(made));
  t := jsonb_set(t, '{expenses,0,expression}', '{"op":"name","args":["lam_rate"]}');
  r := private.tpl_price(shop, t, '{"lam":1}', 10, null, false);
  if r->'price'->>'cost' <> '5' or r->'references'->0->>'key' <> 'lam_rate' then raise exception 'Cost without a formula name: %', r; end if;

  -- A formula name an active template uses can't be changed or removed; one nobody uses can.
  set local session_replication_role = replica;
  t := jsonb_set(t, '{expenses,0,expression}', '{"op":"name","args":["matte_price"]}') || '{"archived":false}';
  insert into public.business_settings(shop_id, modified_by, settings)
    values (shop, owner, jsonb_build_object('pricing', jsonb_build_object('enabled', true, 'templates', jsonb_build_array(t))))
    on conflict (shop_id) do update set settings = excluded.settings;
  set local session_replication_role = origin;
  select version into v from public.services where id = matte;
  set local role authenticated;
  begin
    perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
      'data', jsonb_build_object('id', matte, 'baseVersion', v, 'description', 'Matte', 'materialId', bare, 'price', 10000,
        'costing', '{"key":"matte_new"}'::jsonb, 'modifiedBy', owner)));
    raise exception 'A formula name in use was changed';
  exception when sqlstate 'PT409' then get stacked diagnostics msg = message_text;
    if msg !~ 'Cards' then raise exception 'Wrong refusal: %', msg; end if;
  end;
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
    'data', jsonb_build_object('id', matte, 'baseVersion', v, 'description', 'Matte renamed', 'materialId', bare, 'price', 10000,
      'costing', '{"key":"matte"}'::jsonb, 'modifiedBy', owner)));
  perform public.apply_service_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'service.updated',
    'data', jsonb_build_object('id', own_unknown, 'baseVersion', 1, 'description', 'Matte and labour', 'materialId', bare, 'price', 10000,
      'costing', '{"key":"labour_new","amount":700,"per":1,"basis":"own"}'::jsonb, 'modifiedBy', owner)));
  reset role;
end $test$;
rollback;
