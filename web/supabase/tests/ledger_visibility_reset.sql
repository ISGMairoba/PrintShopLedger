-- Regression for stale incremental copies. All writes roll back.
begin;
do $test$
declare
  actor uuid := gen_random_uuid();
  cashier uuid := gen_random_uuid();
  shop uuid;
  buyer uuid := gen_random_uuid();
  job uuid := gen_random_uuid();
  mark text;
  reply jsonb;
begin
  perform set_config('request.jwt.claim.sub',actor::text,true);
  shop := test.new_shop('Checkpoint test');
  perform test.add_member(shop,cashier,'cashier');
  insert into public.customers(id,shop_id,name,created_at) values(buyer,shop,'Buyer',now());
  insert into public.jobs(id,shop_id,customer_id,service,description,amount,created_at,metadata)
    values(job,shop,buyer,'Print','Example',1000,now(),'{}');
  mark := pg_current_xact_id()::text;
  if private.needs_ledger_reset(shop,mark::xid8) then raise exception 'Ordinary inserts forced a reset'; end if;
  delete from public.jobs where shop_id=shop and id=job;
  reply := public.get_ledger_changes(shop,mark,true);
  if reply->>'full' is distinct from 'true' or reply #> '{ledger,jobs}' is distinct from '[]'::jsonb then
    raise exception 'Deleted job could survive a sync';
  end if;
  if private.needs_ledger_reset(shop,(mark::bigint+1)::text::xid8) then
    raise exception 'Watermark invalidated a later checkpoint';
  end if;
  delete from private.ledger_resets where shop_id=shop;
  update public.shop_members set archived=true where shop_id=shop and user_id=cashier;
  if not private.needs_ledger_reset(shop,mark::xid8) then raise exception 'Staff access reset missed'; end if;
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  if private.needs_ledger_reset(shop,mark::xid8) then raise exception 'Foreign reset was visible'; end if;
end $test$;
rollback;
