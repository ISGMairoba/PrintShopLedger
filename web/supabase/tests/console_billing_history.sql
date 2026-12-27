-- Rollback-only. Out-of-order reversals, duplicate requests and removal safeguards.
begin;
do $test$
declare dev uuid:=gen_random_uuid(); shop uuid; a jsonb; b jsonb; args jsonb; details jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,created_at)
    values(dev,'billing@example.invalid',now(),'{}',now());
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  shop:=test.new_shop('Billing check');
  insert into private.console_members(user_id,name,role) values(dev,'Billing','owner');
  perform set_config('request.jwt.claim.sub',dev::text,true);
  set local role authenticated;
  perform public.console_save_subscription(shop,jsonb_build_object('status','suspended','expiresAt',now()+interval '10 days','reason','Test hold'));
  args:=jsonb_build_object('intentId',gen_random_uuid(),'amount',100000,'paidOn',current_date,'method','Cash');
  begin
    perform public.console_record_payment(shop,args||jsonb_build_object('extendedTo',now()+interval '5 days'));
    raise exception 'Shortened';
  exception when others then if sqlerrm not like 'Extend beyond%' then raise; end if; end;
  args:=args||jsonb_build_object('extendedTo',now()+interval '20 days');
  a:=public.console_record_payment(shop,args);
  if public.console_record_payment(shop,args)->>'id' is distinct from a->>'id' then raise exception 'Duplicate'; end if;
  begin
    perform public.console_record_payment(shop,args||'{"amount":200000}'::jsonb);
    raise exception 'Changed retry';
  exception when others then if sqlerrm not like 'A different payment%' then raise; end if; end;
  -- A second operator still has the pre-payment dates open.
  begin
    perform public.console_save_subscription(shop,jsonb_build_object('status','active',
      'expectedExpiry',now()+interval '10 days','expiresAt',now()+interval '11 days'));
    raise exception 'Stale editor overwrote renewal';
  exception when others then if sqlerrm not like 'Subscription changed.%' then raise; end if; end;
  begin
    perform public.console_record_payment(shop,args||jsonb_build_object('intentId',gen_random_uuid(),
      'expectedStatus','suspended','extendedTo',now()+interval '40 days'));
    raise exception 'Stale payment reactivated subscription';
  exception when others then if sqlerrm not like 'Subscription changed.%' then raise; end if; end;
  b:=public.console_record_payment(shop,args||jsonb_build_object('intentId',gen_random_uuid(),'extendedTo',now()+interval '30 days'));
  perform public.console_void_payment(shop,(a->>'id')::uuid,'First reversal');
  perform public.console_void_payment(shop,(b->>'id')::uuid,'Second reversal');
  details:=public.console_subscription(shop)->'subscription';
  if details->>'status' is distinct from 'suspended' or (details->>'expiresAt')::timestamptz is distinct from now()+interval '10 days'
    then raise exception 'Incorrect restored terms %',details; end if;
  perform public.console_request_removal(shop,'Billing check','Close test shop');
  begin
    perform public.console_record_payment(shop,args);
    raise exception 'Removal not protected';
  exception when others then if sqlerrm not like 'Cancel the scheduled%' then raise; end if; end;
  reset role;
end $test$;
rollback;
