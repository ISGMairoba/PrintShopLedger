begin;
do $test$
declare owner uuid:=gen_random_uuid(); shop uuid; cust uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid();
  txn uuid:=gen_random_uuid(); cfg jsonb; h jsonb;
begin
  perform set_config('request.jwt.claim.sub',owner::text,true);
  shop:=test.new_shop('Transfer test');
  perform test.add_member(shop,staff,'manager');
  set local session_replication_role=replica;
  cfg:='{"branches":[{"id":"main","name":"Main","walletTransfers":true},
    {"id":"b-studio","name":"Studio","walletTransfers":true},
    {"id":"b-closed","name":"Closed","archived":true,"walletTransfers":true},
    {"id":"b-own000","name":"Own","customers":"own","walletTransfers":true},
    {"id":"b-other1","name":"Other"}]}';
  insert into public.business_settings(shop_id,modified_by,settings) values(shop,owner,cfg)
    on conflict(shop_id) do update set settings=excluded.settings;
  insert into public.customers(id,shop_id,name,created_at) values(cust,shop,'Printer',now());
  insert into public.payments(shop_id,id,customer_id,amount,method,paid_on,created_at,wallet_added)
    values(shop,gen_random_uuid(),cust,10000,'Cash',current_date,now(),10000);
  set local session_replication_role=origin;
  perform set_config('request.headers','{"x-psl-branch":"b-studio"}',true);
  perform set_config('request.jwt.claim.sub',staff::text,true);
  begin
    perform public.branch_wallet(shop,cust,'transfer',txn,'main','b-studio',4000,10000);
    raise exception 'Manager moved credit';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner::text,true);
  for i in 2..4 loop
    begin
      perform public.branch_wallet(shop,cust,'transfer',txn,'main',cfg->'branches'->i->>'id',4000,10000);
      raise exception 'Disabled branch';
    exception when others then if sqlerrm not like 'Select two enabled%' then raise; end if; end;
  end loop;
  perform public.branch_wallet(shop,cust,'transfer',txn,'main','b-studio',4000,10000);
  perform public.branch_wallet(shop,cust,'transfer',txn,'main','b-studio',4000,10000);
  begin
    perform public.branch_wallet(shop,cust,'transfer',gen_random_uuid(),'main','b-studio',1000,10000);
    raise exception 'Stale balance';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.branch_wallet(shop,cust,'transfer',gen_random_uuid(),'main','b-studio',6001,6000);
    raise exception 'Overdraft';
  exception when sqlstate 'PT409' then null; end;
  perform public.branch_wallet(shop,cust,'settle',txn,p_reference=>'Bank receipt 42');
  h:=public.branch_wallet(shop,cust,'history');
  if jsonb_array_length(h)<>1 or h->0->>'reference' is distinct from 'Bank receipt 42' then raise exception 'Missing settlement'; end if;
  begin
    perform public.branch_wallet(shop,cust,'settle',txn,p_reference=>'Replacement');
    raise exception 'Settlement overwritten';
  exception when others then if sqlerrm<>'Already settled.' then raise; end if; end;
  begin
    update public.payments set amount=100 where shop_id=shop and id=txn;
    raise exception 'One transfer leg changed';
  exception when others then if sqlerrm not like 'Credit transfers cannot be edited%' then raise; end if; end;
  if (select count(*)<>3 or sum(amount)<>10000 or sum(wallet_added-wallet_used)<>10000
    or sum(wallet_added-wallet_used) filter(where coalesce(branch_id,'main')='main') is distinct from 6000
    or sum(wallet_added-wallet_used) filter(where branch_id='b-studio') is distinct from 4000
    from public.payments where shop_id=shop) then raise exception 'Balance mismatch'; end if;
end $test$;
rollback;
