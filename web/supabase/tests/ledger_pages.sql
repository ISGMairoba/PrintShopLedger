begin;
do $test$
declare shop uuid; buyer uuid:=gen_random_uuid(); response jsonb; complete jsonb;
  part text; token text; rows_seen jsonb; n int;
begin
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  shop:=test.new_shop('Ledger pages');
  insert into public.customers(shop_id,id,name,created_at) values(shop,buyer,'Test customer',now());
  -- Tied timestamps across a page boundary exercise the UUID tiebreaker.
  insert into public.jobs(shop_id,id,customer_id,service,description,amount,created_at)
    select shop,gen_random_uuid(),buyer,'Printing','Test',100,now() from generate_series(1,514);
  insert into public.checkout_records(shop_id,id,customer_id,data,created_at)
    select shop,j.id,buyer,jsonb_build_object('id',j.id,'jobs','[]'::jsonb),j.created_at from public.jobs j where shop_id=shop;
  perform set_config('request.headers','{}',true);
  complete:=public.get_ledger_changes(shop,null,false)->'ledger';
  foreach part in array array['jobs','payments','checkouts','materialHistory'] loop
    token:='start'; rows_seen:='[]'; n:=0;
    loop
      perform set_config('request.headers',jsonb_build_object('x-psl-part',part,'x-psl-page',token)::text,true);
      response:=public.get_ledger_changes(shop,null,true);
      n:=n+1;
      if response->>'page' is distinct from token or jsonb_array_length(response->'ledger'->part)>512 or n>2 then
        raise exception 'Invalid % page %',part,n;
      end if;
      rows_seen:=(response->'ledger'->part)||rows_seen;
      token:=response->>'next';
      exit when token is null;
    end loop;
    if rows_seen is distinct from complete->part or (part in ('jobs','checkouts') and n<>2) then
      raise exception 'Incorrect reconstruction of %',part;
    end if;
  end loop;
end $test$;
rollback;
