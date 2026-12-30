-- Rollback-only fixture. Audit H1 (27 Dec 2026): each sale keeps who owned its item when it was sold.
begin;
do $test$
declare owner uuid := gen_random_uuid(); shop uuid; card uuid := gen_random_uuid(); other uuid := gen_random_uuid();
  who uuid := gen_random_uuid(); early uuid := gen_random_uuid(); late uuid := gen_random_uuid(); offline uuid := gen_random_uuid();
  t0 timestamptz := clock_timestamp(); t1 timestamptz; got text;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Owner at sale');
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings)
  values (shop, owner, '{"branches":[{"id":"main","name":"Main"},{"id":"b-zoo0001","name":"Zoo Road"},{"id":"b-gari001","name":"Gari"}]}')
  on conflict (shop_id) do update set settings = excluded.settings;
  insert into public.customers(shop_id, id, name, phone, address, created_at) values (shop, who, 'Ada', '08031234567', '', now());
  set local session_replication_role = origin;
  insert into public.services(id, shop_id, description, price, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
  select x, shop, 'Item', 100, owner, 'O', owner, 'O', gen_random_uuid() from unnest(array[card, other]) x;
  -- A sale while shared, one after it went to Zoo Road, and one made offline before that but sent after.
  insert into public.jobs(shop_id, id, customer_id, service, description, amount, created_at, metadata)
  values (shop, early, who, 'Item', 'x', 100, clock_timestamp(), jsonb_build_object('serviceId', card, 'itemOwner', 'b-gari001'));
  t1 := clock_timestamp();
  perform pg_sleep(0.01);
  perform public.set_service_owner(shop, card, 'b-zoo0001', 'Zoo makes it');
  perform pg_sleep(0.01);
  insert into public.jobs(shop_id, id, customer_id, service, description, amount, created_at, metadata)
  values (shop, late, who, 'Item', 'x', 100, clock_timestamp(), jsonb_build_object('serviceId', card)),
    (shop, offline, who, 'Item', 'x', 100, t1, jsonb_build_object('serviceId', card));
  perform public.set_service_owner(shop, card, 'b-gari001', 'Moved again');
  for got in select metadata->>'itemOwner' from public.jobs where id = early loop
    if got <> 'main' then raise exception 'The first sale says %, and a device''s own claim is not used', got; end if;
  end loop;
  if (select metadata->>'itemOwner' from public.jobs where id = late) <> 'b-zoo0001' then raise exception 'The later sale moved'; end if;
  if (select metadata->>'itemOwner' from public.jobs where id = offline) <> 'main' then
    raise exception 'The offline sale took the owner of when it was sent, not of when it was made';
  end if;
  -- An ordinary change keeps it, even when a device leaves it out; a change of item follows the new one.
  update public.jobs set metadata = metadata - 'itemOwner' || '{"note":"x"}' where id = late;
  if (select metadata->>'itemOwner' from public.jobs where id = late) <> 'b-zoo0001' then raise exception 'A change lost the owner'; end if;
  update public.jobs set metadata = metadata || jsonb_build_object('serviceId', other) where id = late;
  if (select metadata->>'itemOwner' from public.jobs where id = late) <> 'main' then raise exception 'The corrected item is not followed'; end if;

  -- Existing sales: marked only when it can be proved. version 1 with no changes = never transferred.
  set local session_replication_role = replica;
  update public.jobs set metadata = metadata - 'itemOwner' where shop_id = shop;
  update public.jobs set metadata = metadata || jsonb_build_object('serviceId', other), created_at = '2026-12-26 10:00+01' where id = early;
  update public.jobs set metadata = metadata || jsonb_build_object('serviceId', card), created_at = '2026-12-26 10:00+01' where id = offline;
  -- card: changed owner with nothing recorded (as before this was kept).
  delete from public.service_owner_changes where shop_id = shop;
  perform private.mark_past_item_owners();
  set local session_replication_role = origin;
  if (select metadata->>'itemOwner' from public.jobs where id = early) is distinct from 'main' then raise exception 'A provable sale was not marked'; end if;
  if (select metadata ? 'itemOwner' from public.jobs where id = offline) then raise exception 'An owner was guessed'; end if;
end $test$;
rollback;
