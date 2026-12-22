begin;
do $test$
declare owner uuid:=gen_random_uuid(); shop uuid; response jsonb; combined jsonb:='{}'; key text;
begin
  perform set_config('request.jwt.claim.sub',owner::text,true);
  shop:=test.new_shop('Section downloads');
  foreach key in array array['core','jobs','payments','checkouts','materialHistory'] loop
    perform set_config('request.headers',jsonb_build_object('x-psl-part',key)::text,true);
    response:=public.get_ledger_changes(shop,null,true);
    if response->>'part' is distinct from key or response ? 'full' or response->>'cursor' is null then
      raise exception 'Unexpected section %',key;
    end if;
    if exists(select from jsonb_object_keys(response->'ledger') k where combined ? k) then
      raise exception 'Overlapping section %',key;
    end if;
    combined:=combined || (response->'ledger');
  end loop;
  perform set_config('request.headers','{}',true);
  if combined is distinct from (public.get_ledger_changes(shop,null,false)->'ledger') then
    raise exception 'Incomplete branch copy';
  end if;
end $test$;
rollback;
