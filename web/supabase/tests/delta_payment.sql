-- A checkout relabel must still include the unchanged payment and its allocations.
begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  shop uuid;
  customer uuid := gen_random_uuid();
  job uuid := gen_random_uuid();
  payment uuid := gen_random_uuid();
  payload jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,created_at)
    values(owner_id,'delta-payment@example.invalid',now(),'{}',now());
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  shop := test.new_shop('Delta payments');
  set local session_replication_role = replica;
  insert into public.customers(id,shop_id,name,created_at) values(customer,shop,'Buyer',now());
  insert into public.jobs(id,shop_id,customer_id,service,description,amount,created_at,metadata)
    values(job,shop,customer,'Print','Order',1000,now(),'{}');
  insert into public.payments(id,shop_id,customer_id,amount,method,paid_on,created_at,sync_xid)
    values(payment,shop,customer,1000,'Cash',current_date,now(),'10');
  insert into public.payment_allocations(shop_id,payment_id,job_id,amount)
    values(shop,payment,job,1000);
  insert into public.checkout_records(shop_id,id,customer_id,data,created_at,sync_xid)
    values(shop,payment,customer,jsonb_build_object('id',payment,'methodLabel','Till'),now(),'20');
  set local session_replication_role = origin;
  payload := public.get_ledger_changes(shop,'20',true);
  if payload #>> '{ledger,payments,0,methodLabel}' is distinct from 'Till'
     or payload #>> '{ledger,payments,0,allocations,0,jobId}' is distinct from job::text then
    raise exception 'Missing relabelled payment or allocation';
  end if;
  if public.get_ledger_changes(shop,'21',true) #> '{ledger,payments}' is distinct from '[]'::jsonb then
    raise exception 'Unchanged payments leaked into delta';
  end if;
end $test$;
rollback;
