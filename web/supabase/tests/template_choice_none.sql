-- Pricing templates, Choice of items: a "none" option and an item without a cost (plans: owner, 26 Dec).
begin;
do $test$
declare shop uuid; u uuid := 'b1000000-0000-4000-8000-000000000001'; ev uuid := gen_random_uuid();
  glossy uuid := 'b1000000-0000-4000-8000-000000000011'; matte uuid := 'b1000000-0000-4000-8000-000000000012';
  film uuid := 'b1000000-0000-4000-8000-000000000021'; t jsonb; r jsonb;
begin
  insert into auth.users(id, email, raw_user_meta_data, created_at) values (u, 'choice-none@example.invalid', '{}', now());
  perform set_config('request.jwt.claim.sub', u::text, true);
  insert into public.shops(name) values ('Template choice test') returning id into shop;
  insert into public.shop_members(shop_id, user_id, role, rank, access_level, name, username)
    values (shop, u, 'developer', 5, 5, 'Tester', 'choice-none');
  -- Set up the rows directly (no event triggers): only the pricing is under test.
  set local session_replication_role = replica;
  insert into public.materials(id, shop_id, name, measurement_unit, available, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    values (film, shop, 'Glossy film', 'sheet', 100, u, 'Tester', u, 'Tester', ev);
  -- Glossy has a cost (₦50 a sheet) and its own stock; Matte has no cost.
  insert into public.services(id, shop_id, description, price, material_id, costing, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    values (glossy, shop, 'Glossy lamination', 10000, film, '{"key":"glossy","amount":5000,"per":1}', u, 'Tester', u, 'Tester', ev),
           (matte, shop, 'Matte lamination', 10000, null, null, u, 'Tester', u, 'Tester', ev);
  set local session_replication_role = origin;
  t := jsonb_build_object('id', gen_random_uuid(), 'name', 'Cards', 'variables', jsonb_build_array(
      jsonb_build_object('key','quantity','label','Quantity','kind','number','unit','','default',10,'min',1,'max',1000,'integer',true),
      jsonb_build_object('key','lam','label','Lamination','kind','material','unit','','default',3,'min',1,'max',3,'integer',true,
        'options', jsonb_build_array(
          jsonb_build_object('value',1,'label','Glossy','serviceId',glossy),
          jsonb_build_object('value',2,'label','Matte','serviceId',matte),
          jsonb_build_object('value',3,'label','No lamination')))),
    'computed', jsonb_build_array(jsonb_build_object('key','sheets','label','Sheets','unit','sheet',
      'expression', '{"op":"name","args":["quantity"]}'::jsonb, 'stock', jsonb_build_object('variable','lam'))),
    'expenses', jsonb_build_array(jsonb_build_object('key','lam_cost','label','Lamination',
      'expression', '{"op":"+","args":[{"op":"*","args":[{"op":"name","args":["sheets"]},{"op":"name","args":["lam_rate"]}]},{"op":"number","args":["100"]}]}'::jsonb)),
    'pricing', '{"method":"markup","rate":0,"floor":0,"maxDiscount":0,"rounding":1}'::jsonb);

  r := private.tpl_price(shop, t, '{"lam":3}', 10, null, false);
  if (r->'price'->>'cost') <> '100' or jsonb_array_length(r->'stock') <> 0 then
    raise exception 'None should cost nothing and take no stock: %', r;
  end if;
  r := private.tpl_price(shop, t, '{"lam":2}', 10, null, false);
  if (r->'price'->>'cost') <> '100' or jsonb_array_length(r->'references') <> 0 then
    raise exception 'An item without a cost should count as 0: %', r;
  end if;
  r := private.tpl_price(shop, t, '{"lam":1}', 10, null, false);
  if (r->'price'->>'cost') <> '600' or jsonb_array_length(r->'stock') <> 1 then
    raise exception 'A costed choice should be priced and taken from stock: %', r;
  end if;
end $test$;
rollback;
