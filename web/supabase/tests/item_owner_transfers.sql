-- Rollback-only fixture. Audit H2/H3 (27 Dec 2026): changing who owns an item keeps where it is sold,
-- unless the General Manager says otherwise, and every change is recorded in full.
begin;
do $test$
declare owner uuid := gen_random_uuid(); admin uuid := gen_random_uuid(); shop uuid; card uuid := gen_random_uuid();
  item public.services; b text; got text[]; h jsonb; r record; v integer;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Transfers');
  perform test.add_member(shop, admin, 'admin', 'zoo-admin');
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings)
  values (shop, owner, jsonb_build_object('branches', jsonb_build_array(
    jsonb_build_object('id', 'main', 'name', 'Main branch'),
    jsonb_build_object('id', 'b-titi001', 'name', 'Titi'),
    jsonb_build_object('id', 'b-zoo0001', 'name', 'Zoo Road', 'sells', 'chosen'),
    jsonb_build_object('id', 'b-kid0001', 'name', 'Kid shop', 'sells', 'inherit', 'inheritFrom', 'b-zoo0001'),
    jsonb_build_object('id', 'b-gari001', 'name', 'Gari', 'sells', 'chosen'),
    jsonb_build_object('id', 'b-store01', 'name', 'Store', 'kind', 'store'),
    jsonb_build_object('id', 'b-old0001', 'name', 'Old', 'archived', true)),
    'branchAccess', jsonb_build_object(admin::text, jsonb_build_array('b-zoo0001'))))
  on conflict (shop_id) do update set settings = excluded.settings;
  set local session_replication_role = origin;
  insert into public.services(id, shop_id, description, price, created_by, created_by_label, modified_by, modified_by_label, last_event_id, sold_at)
  values (card, shop, 'Card', 100, owner, 'O', owner, 'O', gen_random_uuid(), '["b-zoo0001","b-old0001"]');
  set local role authenticated;

  -- 1. As an older app sends it (no branches given): nobody stops selling it.
  perform public.set_service_owner(p_shop => shop, p_service => card, p_branch => 'b-zoo0001', p_reason => 'Zoo makes it');
  reset role;
  select * into item from public.services where id = card;
  got := '{}';
  foreach b in array array['main','b-titi001','b-zoo0001','b-kid0001','b-gari001'] loop
    perform set_config('request.headers', jsonb_build_object('x-psl-branch', b)::text, true);
    begin perform private.assert_sold_here(shop, item); got := got || b; exception when sqlstate 'PT409' then null; end;
  end loop;
  if got <> array['main','b-titi001','b-zoo0001','b-kid0001'] then raise exception 'After giving it to Zoo Road it is sold at %', got; end if;
  if not item.sold_at ? 'b-old0001' then raise exception 'A closed branch lost its choice'; end if;
  perform set_config('request.headers', '{}', true);

  -- 2. With the branches chosen, and against a stale copy.
  set local role authenticated;
  begin
    perform public.set_service_owner(shop, card, 'b-gari001', 'Moving it', array['main'], item.version - 1);
    raise exception 'A stale preview was accepted';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.set_service_owner(shop, card, 'b-gari001', 'Moving it', array['b-store01'], item.version);
    raise exception 'A store was accepted as a selling branch';
  exception when others then if sqlerrm <> 'Choose selling branches from the list.' then raise; end if;
  end;
  perform public.set_service_owner(shop, card, 'b-gari001', 'Moving it', array['main'], item.version);
  -- 3. Shared again.
  perform public.set_service_owner(shop, card, null, 'For everyone');
  h := public.get_item_history(shop, card);
  reset role;
  if (select owner_branch from public.services where id = card) is not null then raise exception 'Not shared'; end if;

  -- The record: owners and branches before and after, who, when and why; newest first.
  if jsonb_array_length(h) <> 3 then raise exception 'History has % entries: %', jsonb_array_length(h), h; end if;
  if h->1->>'from' <> 'b-zoo0001' or h->1->>'to' <> 'b-gari001' or h->1->>'reason' <> 'Moving it'
     or h->1->'soldBefore' <> '["main","b-titi001","b-zoo0001","b-kid0001"]' or h->1->'soldAfter' <> '["main","b-gari001"]'
     or h->1->>'by' is null or h->1->>'at' is null then
    raise exception 'Not recorded in full: %', h->1;
  end if;
  if h->0->>'to' is not null or h->0->'soldAfter' <> '["main","b-titi001","b-gari001"]' then raise exception 'Sharing: %', h->0; end if;
  if exists (select 1 from public.service_owner_changes where shop_id = shop and changed_by <> owner) then raise exception 'Wrong person'; end if;

  -- Nobody else may change owners; the record can't be read or written directly.
  perform set_config('request.jwt.claim.sub', admin::text, true);
  set local role authenticated;
  begin perform public.set_service_owner(shop, card, 'b-zoo0001', 'Mine now'); raise exception 'An admin changed the owner';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.service_owner_changes; raise exception 'The record was read directly';
  exception when insufficient_privilege then null; end;
  if jsonb_array_length(public.get_item_history(shop, card)) <> 3 then raise exception 'An admin can read the history'; end if;
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  begin perform public.get_item_history(shop, card); raise exception 'A stranger read the history';
  exception when insufficient_privilege then null; end;
end $test$;
rollback;
