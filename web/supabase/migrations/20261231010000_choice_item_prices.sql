-- PRICE and UNITPRICE use the selected service's branch prices. None has no service or reference.
-- Keep the existing evaluator, permissions, stock handling and snapshot format.
create or replace function pg_temp.patch_choice_price(fn regprocedure, needle text, replacement text)
returns void language plpgsql as $patch$
declare src text := replace(pg_get_functiondef(fn), chr(13)||chr(10), chr(10));
begin
  if cardinality(string_to_array(src,needle)) <> 2 then
    raise exception 'Review choice pricing patch for %: %', fn, needle;
  end if;
  execute replace(src,needle,replacement);
end $patch$;

do $migration$
declare
  price_fn regprocedure := 'private.tpl_price(uuid,jsonb,jsonb,numeric,jsonb,boolean)';
  eval_fn regprocedure := 'private.tpl_eval(jsonb,jsonb,integer)';
begin
  perform pg_temp.patch_choice_price('private.tpl_check_tree(jsonb,integer)',
    $a$op='PRICE' and (c<>2$a$, $a$op in ('PRICE','UNITPRICE') and (c<>2$a$);
  perform pg_temp.patch_choice_price('private.tpl_check_tree(jsonb,integer)',
    $a$(op='PRICE' and c=2)$a$, $a$(op in ('PRICE','UNITPRICE') and c=2)$a$);
  perform pg_temp.patch_choice_price('private.tpl_priced(jsonb,integer)',
    $a$n->>'op' = 'PRICE'$a$, $a$n->>'op' in ('PRICE','UNITPRICE')$a$);
  perform pg_temp.patch_choice_price(eval_fn, $a$elsif op='PRICE' then$a$,
    $a$elsif op in ('PRICE','UNITPRICE') then$a$);
  perform pg_temp.patch_choice_price(eval_fn,
    $a$r:=private.tpl_r12(private.tpl_item_total(vals->('$'||(args->0->'args'->>0)),private.tpl_eval(args->1,vals,depth+1)));$a$,
    $b$k:=private.tpl_eval(args->1,vals,depth+1);
  s:=private.tpl_item_total(vals->('$'||(args->0->'args'->>0)),k);
  -- Round the effective rate only once, after dividing the full pack-and-single total.
  if op='UNITPRICE' and k>0 then
    r:=div(2*s*1000000000000+k,2*k)/1000000000000;
  else r:=private.tpl_r12(s); end if;$b$);
  perform pg_temp.patch_choice_price(price_fn,
    $a$declare counted text[]$a$, $b$declare choice_prices jsonb:='{}'; counted text[]$b$);
  perform pg_temp.patch_choice_price(price_fn,
    $a$if not o ? 'serviceId' then vals:=$a$,
    $b$choice_prices:=choice_prices||jsonb_build_object(v->>'key'||'_price',o->'serviceId');
  if not o ? 'serviceId' then vals:=$b$);
  perform pg_temp.patch_choice_price(price_fn,
    $a$if nm ~ '_price$' then select * into svc from public.services where shop_id=p_shop and not archived and costing->>'key'=left(nm,-6);svc:=private.branch_service(p_shop,svc);end if;$a$,
    $b$if choice_prices ? nm then
      if exists(select from public.services where shop_id=p_shop and not archived
        and costing->>'key'=left(nm,-6) and id is distinct from (choice_prices->>nm)::uuid) then
        raise exception 'Rename the choice "%". An item uses the same formula name.',left(nm,-6) using errcode='PT409';
      end if;
      if choice_prices->>nm is null then
        vals:=vals||jsonb_build_object(nm,0,'$'||nm,jsonb_build_object('amount',0));
        continue;
      end if;
      select * into svc from public.services where shop_id=p_shop and not archived and id=(choice_prices->>nm)::uuid;
      svc:=private.branch_service(p_shop,svc);
    elsif nm ~ '_price$' then
      select * into svc from public.services where shop_id=p_shop and not archived and costing->>'key'=left(nm,-6);
      svc:=private.branch_service(p_shop,svc);
    end if;$b$);
end $migration$;
