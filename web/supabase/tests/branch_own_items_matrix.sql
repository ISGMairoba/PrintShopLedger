-- Rollback-only fixture. Re-check of #351 (27 Dec 2026): where an owned or shared item is sold, over
-- every catalogue configuration. tests/branch-own-items-matrix.test.mjs checks the app the same way.
begin;
do $test$
declare owner uuid := gen_random_uuid(); shop uuid; item public.services; c record; b text; got text[];
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Catalogue matrix');
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings)
  values (shop, owner, jsonb_build_object('branches', jsonb_build_array(
    jsonb_build_object('id', 'main', 'name', 'Main branch'),
    jsonb_build_object('id', 'b-titi001', 'name', 'Titi', 'sells', 'inherit', 'inheritFrom', 'main'),
    jsonb_build_object('id', 'b-kiosk01', 'name', 'Kiosk', 'sells', 'inherit', 'inheritFrom', 'b-titi001'),
    jsonb_build_object('id', 'b-zoo0001', 'name', 'Zoo Road', 'sells', 'chosen'),
    jsonb_build_object('id', 'b-kid0001', 'name', 'Kid shop', 'sells', 'inherit', 'inheritFrom', 'b-zoo0001'),
    jsonb_build_object('id', 'b-stand01', 'name', 'Stand', 'sells', 'inherit', 'inheritFrom', 'b-kid0001'),
    jsonb_build_object('id', 'b-gari001', 'name', 'Gari', 'sells', 'chosen', 'inheritFrom', 'b-zoo0001'))))
  on conflict (shop_id) do update set settings = excluded.settings;
  set local session_replication_role = origin;
  for c in select * from (values
    (null::text, '[]'::jsonb, array['main','b-titi001','b-kiosk01']),
    (null, '["b-zoo0001"]', array['main','b-titi001','b-kiosk01','b-zoo0001','b-kid0001','b-stand01']),
    ('b-titi001', '[]', array['b-titi001','b-kiosk01']),
    ('b-kiosk01', '[]', array['b-kiosk01']),
    ('b-zoo0001', '[]', array['b-zoo0001','b-kid0001','b-stand01']),
    ('b-kid0001', '[]', array['b-kid0001','b-stand01']),
    ('b-stand01', '[]', array['b-stand01']),
    ('b-gari001', '[]', array['b-gari001'])) x(who, sold, want)
  loop
    item.id := gen_random_uuid(); item.shop_id := shop; item.description := 'Item';
    item.owner_branch := c.who; item.sold_at := c.sold;
    got := '{}';
    foreach b in array array['main','b-titi001','b-kiosk01','b-zoo0001','b-kid0001','b-stand01','b-gari001'] loop
      perform set_config('request.headers', jsonb_build_object('x-psl-branch', b)::text, true);
      begin
        perform private.assert_sold_here(shop, item);
        got := got || b;
      exception when sqlstate 'PT409' then null;
      end;
    end loop;
    if got <> c.want then
      raise exception 'Owner %, sold at %: sold in %, expected %', coalesce(c.who, 'the business'), c.sold, got, c.want;
    end if;
  end loop;
end $test$;
rollback;
