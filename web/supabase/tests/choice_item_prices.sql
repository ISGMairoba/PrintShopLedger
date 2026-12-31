begin;
do $test$
declare u uuid := gen_random_uuid(); shop uuid; result jsonb;
  t jsonb := $json${"variables":[{"key":"quantity","min":1,"max":1000},{"key":"card_type","kind":"material","min":1,"max":2,"options":[{"value":1,"serviceId":"c0000000-0000-4000-8000-000000000100"},{"value":2}]}],"computed":[],"expenses":[{"key":"e0","label":"test","expression":{"op":"PRICE","args":[{"op":"name","args":["card_type_price"]},{"op":"number","args":["25"]}]}},{"key":"e1","label":"test","expression":{"op":"UNITPRICE","args":[{"op":"name","args":["card_type_price"]},{"op":"number","args":["25"]}]}},{"key":"e2","label":"test","expression":{"op":"name","args":["card_type_price"]}},{"key":"e3","label":"test","expression":{"op":"UNITPRICE","args":[{"op":"name","args":["paper_price"]},{"op":"number","args":["25"]}]}},{"key":"e4","label":"test","expression":{"op":"UNITPRICE","args":[{"op":"name","args":["card_type_price"]},{"op":"number","args":["0"]}]}}],"pricing":{"method":"markup","rate":0,"floor":0,"rounding":0.01}}$json$;
begin
  perform set_config('request.jwt.claim.sub',u::text,true);
  shop := test.new_shop('Choice prices');
  set local session_replication_role = replica;
  insert into public.services(id, shop_id, description, price, costing, pack_prices, created_at, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    values ('c0000000-0000-4000-8000-000000000100',shop,'Paper',10000,'{"key":"paper","amount":5000,"per":1}','[{"quantity":10,"price":80000}]',now(),u,'O',u,'O',gen_random_uuid());
  set local session_replication_role = origin;
  perform private.tpl_check_tree(t#>'{expenses,1,expression}',0);
  result := private.tpl_price(shop,t,'{"card_type":1}',100,null,false);
  if result#>>'{price,cost}' is distinct from '2368' then raise exception 'Wrong pack prices %',result; end if;
  result := private.tpl_price(shop,t,'{"card_type":2}',100,null,false);
  if result#>>'{price,cost}' is distinct from '84' then raise exception 'None added a charge %',result; end if;
end $test$;
rollback;
