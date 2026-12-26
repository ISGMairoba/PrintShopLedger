-- Rollback-only fixture. Audit 26 Dec 2026, C2 (owner's decision 2): only existing materials borrow
-- their cost from an item; a new material never does; a material that has had its own cost price never
-- borrows again.
begin;
do $test$
declare owner uuid := gen_random_uuid(); shop uuid; ev uuid := gen_random_uuid();
  old_paper uuid := gen_random_uuid(); new_card uuid := gen_random_uuid(); r jsonb; l jsonb;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Borrowed costs');
  -- An existing material (made before the change: own_cost_only false) with a fixed-total item on it.
  set local session_replication_role = replica;
  insert into public.materials(id, shop_id, name, measurement_unit, available, created_by, created_by_label, modified_by, modified_by_label, last_event_id, own_cost_only)
    values (old_paper, shop, 'Old paper', 'sheet', 10, owner, 'Owner', owner, 'Owner', ev, false);
  insert into public.services(id, shop_id, description, price, material_id, costing, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    values (gen_random_uuid(), shop, 'Old printing', 5000, old_paper, '{"key":"old_print","amount":2500,"per":1}', owner, 'Owner', owner, 'Owner', ev);
  set local session_replication_role = origin;
  set local role authenticated;
  -- A new material, made the usual way.
  perform public.apply_material_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'material.created',
    'data', jsonb_build_object('id', new_card, 'name', 'New card', 'available', 10, 'measurementUnit', 'sheet',
      'requireSize', false, 'modifiedBy', owner, 'modifiedByLabel', 'Owner', 'modifiedAt', now())));
  reset role;
  set local session_replication_role = replica;
  insert into public.services(id, shop_id, description, price, material_id, costing, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    values (gen_random_uuid(), shop, 'Certificate', 50000, new_card, '{"key":"cert","amount":26000,"per":1}', owner, 'Owner', owner, 'Owner', ev);
  set local session_replication_role = origin;

  if not (select own_cost_only from public.materials where id = new_card) then raise exception 'A new material may borrow'; end if;
  if (select own_cost_only from public.materials where id = old_paper) then raise exception 'An existing material stopped borrowing'; end if;

  -- Job cost stamps: the old paper borrows ₦25; the new card does not borrow ₦260.
  r := private.cost_rates_for(shop, jsonb_build_object('materialId', old_paper));
  if (r->'materials'->>old_paper::text)::numeric <> 2500 then raise exception 'Old paper did not borrow: %', r; end if;
  r := private.cost_rates_for(shop, jsonb_build_object('materialId', new_card));
  if r->'materials'->>new_card::text is not null then raise exception 'New card borrowed: %', r; end if;
  if private.tpl_material_rate(shop, new_card) <> 0 then raise exception 'Template rate borrowed for the new card'; end if;

  -- The download says which never borrow.
  set local role authenticated;
  l := public.get_ledger(shop);
  reset role;
  if not exists (select 1 from jsonb_array_elements(l->'materials') x where x->>'id' = new_card::text and (x->>'ownCostOnly')::boolean) then
    raise exception 'ownCostOnly not sent';
  end if;
  if exists (select 1 from jsonb_array_elements(l->'materials') x where x->>'id' = old_paper::text and x ? 'ownCostOnly') then
    raise exception 'An existing material changed in the download';
  end if;

  -- Once the old paper has its own cost price it never borrows again, even after it is cleared.
  set local role authenticated;
  perform public.apply_material_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'material.updated',
    'data', jsonb_build_object('id', old_paper, 'baseVersion', 1, 'name', 'Old paper', 'available', 10, 'measurementUnit', 'sheet',
      'requireSize', false, 'costPrice', 1000, 'modifiedBy', owner, 'modifiedByLabel', 'Owner', 'modifiedAt', now())));
  perform public.apply_material_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'material.updated',
    'data', jsonb_build_object('id', old_paper, 'baseVersion', 2, 'name', 'Old paper', 'available', 10, 'measurementUnit', 'sheet',
      'requireSize', false, 'costPrice', null, 'modifiedBy', owner, 'modifiedByLabel', 'Owner', 'modifiedAt', now())));
  reset role;
  if (select cost_price from public.materials where id = old_paper) is not null then raise exception 'Cost price not cleared'; end if;
  if not (select own_cost_only from public.materials where id = old_paper) then raise exception 'Went back to borrowing'; end if;
  r := private.cost_rates_for(shop, jsonb_build_object('materialId', old_paper));
  if r->'materials'->>old_paper::text is not null then raise exception 'Borrowed again after its own cost: %', r; end if;
end $test$;
rollback;
