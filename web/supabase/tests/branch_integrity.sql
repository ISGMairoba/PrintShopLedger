-- Same customer, two locations. Exercise the actual checkout RPC and rejection path.
begin;
-- Use the same business day as private.ensure_branch_cash, including after midnight in Lagos.
set local time zone 'Africa/Lagos';
do $test$
declare
  owner uuid := gen_random_uuid(); shop uuid; customer uuid := gen_random_uuid();
  count_id uuid := gen_random_uuid(); debt uuid := gen_random_uuid(); sale uuid := gen_random_uuid(); account uuid; event jsonb;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner, 'role', 'authenticated')::text, true);
  shop := test.new_shop('Branch integrity');
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings)
    values (shop, owner, '{"branches":[{"id":"main","name":"Main"},{"id":"b-ikeja01","name":"Ikeja"},{"id":"b-store01","name":"Store","kind":"store"}]}')
    on conflict (shop_id) do update set settings = public.business_settings.settings || excluded.settings;
  insert into public.customers(id, shop_id, name, created_at) values (customer, shop, 'Shared customer', now());
  insert into public.jobs(id, shop_id, customer_id, service, description, amount, created_at, metadata)
    values (debt, shop, customer, 'Print', 'Earlier Main job', 500000, now(), '{}');
  insert into public.payments(id, shop_id, customer_id, amount, method, paid_on, created_at, wallet_added)
    values (gen_random_uuid(), shop, customer, 20000, 'Cash', current_date, now(), 20000);
  insert into public.stock_records(shop_id,collection,id,data)
    values (shop,'stockCounts',count_id,'{"version":1,"status":"open","branch":"main"}');
  set local session_replication_role = origin;
  perform private.ensure_branch_cash(shop);
  select id into strict account from public.business_operations_records
    where shop_id=shop and collection='moneyAccounts' and data->>'branch'='b-ikeja01';
  perform set_config('request.headers','{"x-psl-branch":"b-ikeja01"}',true);
  begin
    perform public.apply_stock_count_event(shop,jsonb_build_object('id',gen_random_uuid(),'kind','count.cancelled',
      'data',jsonb_build_object('id',count_id,'baseVersion',1,'modifiedBy',owner)));
    raise exception 'Another location cancelled a Main count';
  exception when sqlstate 'PT409' then
    if sqlerrm <> 'This count belongs to another location.' then raise; end if;
  end;
  event := jsonb_build_object('id',sale,'kind','checkout.completed','data',jsonb_build_object(
    'id',sale,'customerId',customer,'createdBy',owner,'createdAt',now(),'paidOn',current_date,
    'method','Cash','useWallet',false,'accountId',account,'reference','','jobs','[]'::jsonb,'allocations','[]'::jsonb,
    'expectedAccount','wallet=0;','cashReceived',10000,'total',0,'allocated',0,
    'walletAdded',10000,'walletUsed',0,'walletAfter',10000,'outstandingBefore',0,'outstandingAfter',0));
  begin
    perform public.apply_checkout_event(shop,jsonb_set(event,'{data,allocations}',
      jsonb_build_array(jsonb_build_object('jobId',debt,'amount',10000))));
    raise exception 'Cross-branch allocation unexpectedly succeeded';
  exception when others then
    if sqlerrm <> 'Invalid job allocation' then raise; end if;
  end;
  perform public.apply_checkout_event(shop,event);
  if public.checkout_account_token(shop,customer) <> 'wallet=10000;' then
    raise exception 'Wrong branch wallet balance';
  end if;
  perform set_config('request.headers','{"x-psl-branch":"b-store01"}',true);
  begin
    -- A new sale (the same one sent again is already applied and accepted, issue #320).
    perform public.apply_checkout_event(shop,jsonb_set(jsonb_set(event,'{id}',to_jsonb('5a7e0000-0000-4000-8000-000000000001'::text)),
      '{data,id}',to_jsonb('5a7e0000-0000-4000-8000-000000000001'::text)));
    raise exception 'A stock-only store accepted checkout';
  exception when others then
    if sqlerrm <> 'Choose a sales branch. Stores only hold stock.' then raise; end if;
  end;
  perform set_config('request.headers','{}',true);
  if public.checkout_account_token(shop,customer) <> 'wallet=20000;' || debt::text || ':500000' then
    raise exception 'Main balance changed';
  end if;
end $test$;
rollback;
