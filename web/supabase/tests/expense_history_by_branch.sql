-- Audit E1 (27 Dec 2026): an expense's change history is downloaded only where the expense is.
begin;
do $test$
declare owner uuid := gen_random_uuid(); staff uuid := gen_random_uuid(); wide uuid := gen_random_uuid();
  shop uuid; one uuid; here uuid := gen_random_uuid(); there uuid := gen_random_uuid(); since text;
  who record; way text; got jsonb; ids text[];
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Expense history');
  perform test.add_member(shop, staff, 'cashier');
  perform test.add_member(shop, wide, 'admin');
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings) values (shop, owner, jsonb_build_object(
    'branches', '[{"id":"main","name":"Main"},{"id":"b-zoo0001","name":"Zoo"}]'::jsonb,
    'branchAccess', jsonb_build_object(staff::text, '["b-zoo0001"]'::jsonb, wide::text, '["*"]'::jsonb)))
    on conflict (shop_id) do update set settings = excluded.settings;
  insert into public.expenses(id, shop_id, branch_id, data, sync_xid) values
    (here, shop, 'b-zoo0001', jsonb_build_object('id', here, 'incurredOn', '2026-12-01'), pg_current_xact_id()),
    (there, shop, null, jsonb_build_object('id', there, 'incurredOn', '2026-12-01'), pg_current_xact_id());
  insert into public.expense_changes(id, shop_id, expense_id, data, sync_xid)
    select gen_random_uuid(), shop, e, jsonb_build_object('expenseId', e, 'changedAt', now()), pg_current_xact_id()
      from unnest(array[here, there]) e;
  set local session_replication_role = origin;
  since := pg_current_xact_id()::text;

  -- Each person, at each branch, by every download that answers: (person, branch, expected expenses).
  for who in select * from (values
      ('owner', owner, 'b-zoo0001', array[here, there]),
      ('every branch', wide, 'b-zoo0001', array[here, there]),
      ('one branch', staff, 'b-zoo0001', array[here]),
      ('one branch, naming no branch', staff, null, array[]::uuid[]),
      ('one branch, naming another', staff, 'main', array[]::uuid[])) x(name, id, branch, expected) loop
    perform set_config('request.jwt.claim.sub', who.id::text, true);
    perform set_config('request.headers', coalesce(jsonb_build_object('x-psl-branch', who.branch), '{}')::text, true);
    foreach way in array array['full', 'whole', 'changes', 'core', 'older'] loop
      if way = 'core' then
        perform set_config('request.headers', (coalesce(jsonb_build_object('x-psl-branch', who.branch), '{}') || '{"x-psl-part":"core"}')::text, true);
      end if;
      got := case way
        when 'full' then public.get_ledger(shop)
        when 'whole' then public.get_ledger_changes(shop)->'ledger'
        when 'changes' then public.get_ledger_changes(shop, since)->'ledger'
        when 'core' then public.get_ledger_changes(shop, null, true)->'ledger'
        else public.get_ledger_before_min_order(shop) end;
      perform set_config('request.headers', coalesce(jsonb_build_object('x-psl-branch', who.branch), '{}')::text, true);
      ids := array(select h->>'expenseId' from jsonb_array_elements(got->'expenseHistory') h order by 1);
      if ids is distinct from array(select e::text from unnest(who.expected) e order by 1) then
        raise exception '%, %: history of % expenses, expected %', who.name, way, cardinality(ids), cardinality(who.expected);
      end if;
      if jsonb_array_length(got->'expenses') <> cardinality(who.expected) then
        raise exception '%, %: % expenses', who.name, way, jsonb_array_length(got->'expenses');
      end if;
    end loop;
  end loop;
end $test$;
rollback;
