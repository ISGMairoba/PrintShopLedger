-- Rollback-only regression: old rows must not disappear behind the former 300/1000-row caps.
begin;
do $test$
declare
  dev uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid();
  shop uuid; other_shop uuid; device uuid:=gen_random_uuid(); other_device uuid:=gen_random_uuid();
  r jsonb; refused boolean:=false;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,created_at)
    values(dev,'investigation@example.invalid',now(),'{}',now());
  perform set_config('request.jwt.claim.sub',stranger::text,true);
  shop:=test.new_shop('Investigation first'); other_shop:=test.new_shop('Investigation second',gen_random_uuid());
  if shop=other_shop then raise exception 'Expected two separate businesses'; end if;
  insert into private.console_members(user_id,name,role) values(dev,'Investigation owner','owner');
  insert into public.devices(shop_id,id,name,pending,held,sync_failures,last_seen)
    values(shop,device,'Device old incident',2,1,3,now()-interval '2 days'),
          (other_shop,other_device,'Other device',0,0,0,now());
  insert into public.device_problems(shop_id,device_id,kind,message,last_at)
    select shop,device,'error','Noise '||n,now() from generate_series(1,301) n;
  insert into public.device_problems(shop_id,device_id,kind,message,last_at)
    values(shop,device,'sync','Rare historical incident',now()-interval '1 year'),
          (other_shop,other_device,'sync','Rare historical incident',now());
  insert into public.console_actions(shop_id,actor,actor_name,action,details,at)
    select shop,dev,'Investigation owner','business.viewed','{}',now() from generate_series(1,1001);
  insert into public.console_actions(shop_id,actor,actor_name,action,details,at)
    values(shop,dev,'Investigation owner','device.fresh-copy',jsonb_build_object('id',device,'device','Device old incident'),now()-interval '1 year'),
    (other_shop,dev,'Investigation owner','device.fresh-copy',jsonb_build_object('id',other_device),now());
  set local role authenticated;
  begin perform public.console_devices_page(); exception when insufficient_privilege then refused:=true; end;
  if not refused then raise exception 'Non-console device access'; end if;
  refused:=false;
  begin perform public.console_problems_page(); exception when insufficient_privilege then refused:=true; end;
  if not refused then raise exception 'Non-console problem access'; end if;
  refused:=false;
  begin perform public.console_activity_page(); exception when insufficient_privilege then refused:=true; end;
  if not refused then raise exception 'Non-console activity access'; end if;
  perform set_config('request.jwt.claim.sub',dev::text,true);
  r:=public.console_devices_page(shop,'failing','old incident',0,1);
  if (r->>'count')::int<>1 or (r->'rows'->0->>'openProblems')::int<>302 then raise exception 'Device search/count failed %',r; end if;
  r:=public.console_devices(shop);
  if (r->0->>'openProblems')::int<>302 then raise exception 'Business device count truncated %',r; end if;
  r:=public.console_problems_page(shop,device,true,'sync','rare historical',0,1);
  if (r->>'count')::int<>1 or r->'rows'->0->>'message'<>'Rare historical incident' then raise exception 'Old problem hidden %',r; end if;
  r:=public.console_problems_page(shop,device,true,'error','noise',50,50);
  if (r->>'count')::int<>301 or jsonb_array_length(r->'rows')<>50 then raise exception 'Problem pagination failed %',r; end if;
  r:=public.console_activity_page(shop,device,'','device','fresh copy','{"device.fresh-copy":"Asked a device for a fresh copy"}',null,null,0,1);
  if (r->>'count')::int<>1 or r->'rows'->0->>'action'<>'device.fresh-copy' then raise exception 'Old action hidden %',r; end if;
  r:=public.console_activity_page(shop,null,'','business','',null,null,null,1000,50);
  if (r->>'count')::int<>1001 or jsonb_array_length(r->'rows')<>1 then raise exception 'Activity pagination failed %',r; end if;
  r:=public.console_activity_page(shop,device,'','device','',null,current_date,current_date,0,50);
  if (r->>'count')::int<>0 then raise exception 'Activity date filter failed %',r; end if;
  reset role;
end $test$;
rollback;
