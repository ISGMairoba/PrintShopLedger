-- Rollback-only: recorded collections must not include voids or out-of-range payments.
begin;
do $test$
declare
  dev uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  shop uuid;
  second uuid;
  payment jsonb;
  r jsonb;
  key text := 'ledger-test-' || gen_random_uuid()::text;
  refused boolean := false;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,created_at)
    values(dev,'ledger-test@example.invalid',now(),'{}',now());
  perform set_config('request.jwt.claim.sub', other::text, true);
  shop := test.new_shop('Payment ledger shop');
  second := test.new_shop('Second payment ledger shop');
  insert into private.console_members(user_id,name,role) values(dev,'Ledger tester','owner');
  set local role authenticated;
  begin
    perform public.console_payment_ledger(current_date,current_date);
  exception when others then refused := true;
  end;
  if not refused then raise exception 'Non-console account could read payment ledger'; end if;
  perform set_config('request.jwt.claim.sub',dev::text,true);
  payment := public.console_record_payment(shop,jsonb_build_object('amount',250000,'paidOn',current_date,'method','Cash','reference',key,'intentId',gen_random_uuid()));
  perform public.console_record_payment(second,jsonb_build_object('amount',99000,'paidOn',current_date-1,'method','Cash','reference',key,'intentId',gen_random_uuid()));
  declare voided jsonb;
  begin
    voided := public.console_record_payment(second,jsonb_build_object('amount',100000,'paidOn',current_date,'method','Cash','reference',key,'intentId',gen_random_uuid()));
    perform public.console_void_payment(second,(voided->>'id')::uuid,'Recorded by mistake');
  end;
  r := public.console_payment_ledger(current_date,current_date,key,0,1);
  if (r->>'count')::int <> 2 or (r->>'validCount')::int <> 1 or (r->>'collected')::bigint <> 250000 or jsonb_array_length(r->'rows') <> 1 then
    raise exception 'Wrong payment totals %',r;
  end if;
  r := public.console_payment_ledger(current_date,current_date,key,1,1);
  if jsonb_array_length(r->'rows') <> 1 or (r->>'collected')::bigint <> 250000 then raise exception 'Wrong second page %',r; end if;
  r := public.console_payment_ledger(current_date,current_date,'PSL-'||lpad(payment->>'receiptNo',greatest(6,length(payment->>'receiptNo')),'0'));
  if (r->>'count')::int <> 1 or r->'rows'->0->>'id' is distinct from payment->>'id' then raise exception 'Receipt search failed %',r; end if;
  reset role;
end $test$;
rollback;
