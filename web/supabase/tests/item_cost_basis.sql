-- An item's own cost on top of its material (owner, 26 Dec 2026).
begin;
do $test$
declare shop uuid; u uuid := 'b2000000-0000-4000-8000-000000000001'; ev uuid := gen_random_uuid();
  paper uuid := 'b2000000-0000-4000-8000-000000000021'; printing uuid := 'b2000000-0000-4000-8000-000000000011';
  ream uuid := 'b2000000-0000-4000-8000-000000000012'; svc public.services; r jsonb;
begin
  if not private.valid_costing('{"key":"printing","amount":1500,"per":1,"basis":"own"}') then raise exception 'own basis refused'; end if;
  if private.valid_costing('{"key":"printing","amount":1500,"per":1,"basis":"total"}') then raise exception 'unknown basis accepted'; end if;
  if private.valid_costing('{"key":"printing","basis":"own"}') then raise exception 'basis without an amount accepted'; end if;

  insert into auth.users(id, email, raw_user_meta_data, created_at) values (u, 'item-cost@example.invalid', '{}', now());
  perform set_config('request.jwt.claim.sub', u::text, true);
  insert into public.shops(name) values ('Item cost test') returning id into shop;
  insert into public.shop_members(shop_id, user_id, role, rank, access_level, name, username)
    values (shop, u, 'developer', 5, 5, 'Tester', 'item-cost');
  set local session_replication_role = replica;
  -- A material from before 26 Dec: it may borrow its cost from an item (own_cost_only false).
  insert into public.materials(id, shop_id, name, measurement_unit, available, created_by, created_by_label, modified_by, modified_by_label, last_event_id, own_cost_only)
    values (paper, shop, 'A4 paper', 'sheet', 100, u, 'Tester', u, 'Tester', ev, false);
  -- Printing: ₦15 of its own a sheet, on top of the paper. A ream item gives the paper ₦10 a sheet.
  insert into public.services(id, shop_id, description, price, material_id, costing, created_at, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    values (printing, shop, 'Printing', 5000, paper, '{"key":"printing","amount":1500,"per":1,"basis":"own"}', now() - interval '1 day', u, 'Tester', u, 'Tester', ev),
           (ream, shop, 'Paper ream', 500000, paper, '{"key":"ream","amount":500000,"per":500}', now(), u, 'Tester', u, 'Tester', ev);
  set local session_replication_role = origin;

  select * into svc from public.services where id = printing;
  r := private.tpl_ref(shop, svc);
  if r->>'rate' <> '25' or r->>'materialRate' <> '10' or r->>'basis' <> 'own' then raise exception 'Template rate: %', r; end if;

  -- The material's cost never comes from an own-part cost (Printing is older, but it is skipped).
  r := private.cost_rates_for(shop, jsonb_build_object('serviceId', printing, 'materialId', paper));
  if (r->>'service')::numeric <> 1500 or r->>'serviceBasis' <> 'own' or (r->'materials'->>paper::text)::numeric <> 1000 then
    raise exception 'Cost stamp: %', r;
  end if;
  r := private.cost_rates_for(shop, jsonb_build_object('serviceId', ream, 'materialId', paper));
  if r ? 'serviceBasis' then raise exception 'A whole cost should carry no basis: %', r; end if;

  -- A cost price on the paper wins: ₦12 a sheet, so Printing is ₦27.
  set local session_replication_role = replica;
  update public.materials set cost_price = 1200 where id = paper;
  set local session_replication_role = origin;
  r := private.tpl_ref(shop, svc);
  if r->>'rate' <> '27' then raise exception 'Template rate after the paper price: %', r; end if;
end $test$;
rollback;
