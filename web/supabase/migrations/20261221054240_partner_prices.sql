-- Keep customer prices separate from dedicated finished-stock services. One customer
-- may have several configurations of one template, and quantity is not a configuration key.
alter table public.stock_records drop constraint stock_records_collection_check;
alter table public.stock_records add constraint stock_records_collection_check
  check (collection in ('stockCounts','materialShelves','partnerItems','partnerPrices'));

create function private.partner_eligible(shop uuid, customer uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select from public.business_settings b where b.shop_id=shop
   and b.settings->'features'->'Partners'='true'::jsonb
   and (b.settings->'features'->'Partner stock required' is distinct from 'true'::jsonb or
     exists(select from public.stock_records r where r.shop_id=shop and collection='partnerItems'
       and r.data->>'customerId'=customer::text and r.data->>'status'='active')))
$$;

create function private.partner_rate(shop uuid, customer uuid, line jsonb) returns jsonb
language sql stable set search_path='' as $$
 select r.data from public.stock_records r
 where r.shop_id=shop and r.collection='partnerPrices' and r.data->'ended'='false'::jsonb
 and r.data->>'customerId'=customer::text and r.data->>'serviceId'=line->>'serviceId'
 and r.data->'template'=to_jsonb(line ? 'templateSnapshot')
 and line#>'{templateSnapshot,template,custom}' is distinct from 'true'::jsonb
 and r.data->'inputs'=coalesce(line#>'{templateSnapshot,inputs}','{}'::jsonb)
 and r.data->'variantPicks'=coalesce(line#>'{templateSnapshot,variantPicks}','{}'::jsonb)
 and private.partner_eligible(shop,customer)
$$;

-- Called under the existing shop lock after the partner event's identity and retry checks.
create function private.save_partner_price(shop uuid, d jsonb, lvl int, actor uuid) returns void
language plpgsql set search_path='' as $$
declare old jsonb; rec jsonb; v int; customer uuid := (d->>'customerId')::uuid;
 service uuid := (d->>'serviceId')::uuid; key_id uuid := (d->>'id')::uuid; price numeric := (d->>'price')::numeric;
begin
 if lvl is null or lvl<3 then raise exception 'Only managers and above may change partner prices'; end if;
 select data into old from public.stock_records where shop_id=shop and collection='partnerPrices' and id=key_id;
 v:=coalesce((old->>'version')::int,0);
 if (d->>'baseVersion')::int is distinct from v or old->'ended'='true'::jsonb then
   raise exception 'Reopen the latest partner price' using errcode='PT409'; end if;
 if d->'ended'='true'::jsonb then
   if old is null then raise exception 'Missing partner price'; end if;
   rec:=old || '{"ended":true}'::jsonb;
 else
   if not private.partner_eligible(shop,customer) or not exists(select from public.customers c
     where c.shop_id=shop and c.id=customer and not c.archived and not (lower(trim(c.name))='walk-in customer' and coalesce(c.phone,'') !~ '[0-9]'))
   then raise exception 'Choose an eligible saved partner'; end if;
   if price is null or price<=0 or price>100000000000 or price<>trunc(price)
     or jsonb_typeof(d->'inputs') is distinct from 'object' or jsonb_typeof(d->'variantPicks') is distinct from 'object'
     or jsonb_typeof(d->'template') is distinct from 'boolean' then raise exception 'Invalid partner price'; end if;
   if d->'template'='true'::jsonb then
     if not exists(select from jsonb_array_elements(private.branch_settings(shop,private.request_branch(shop))->'pricing'->'templates') t
       where t->>'id'=service::text and t->'archived'='false'::jsonb) then raise exception 'Choose an active template'; end if;
   elsif d->'inputs'<>'{}'::jsonb or d->'variantPicks'<>'{}'::jsonb or not exists(
     select from public.services s where s.shop_id=shop and s.id=service and not s.archived and not s.private)
   then raise exception 'Choose an active service'; end if;
   if exists(select from public.stock_records r where r.shop_id=shop and r.collection='partnerPrices'
     and r.id<>key_id and r.data->'ended'='false'::jsonb and r.data->>'customerId'=customer::text
     and r.data->>'serviceId'=service::text and r.data->'inputs'=d->'inputs' and r.data->'template'=d->'template'
     and r.data->'variantPicks'=d->'variantPicks') then raise exception 'Edit the existing price for this configuration'; end if;
   rec:=jsonb_build_object('id',key_id,'serviceId',service,'customerId',customer,'template',d->'template',
     'inputs',d->'inputs','variantPicks',d->'variantPicks','price',price,'ended',false);
 end if;
 rec:=rec || jsonb_build_object('version',v+1,'modifiedBy',actor,'modifiedAt',now());
 insert into public.stock_records(shop_id,collection,id,data) values(shop,'partnerPrices',key_id,rec)
 on conflict(shop_id,collection,id) do update set data=excluded.data;
end $$;
revoke all on function private.partner_eligible(uuid,uuid), private.partner_rate(uuid,uuid,jsonb),
 private.save_partner_price(uuid,jsonb,int,uuid) from public,anon,authenticated;

-- Extend both incremental and full downloads and keep the sale's existing validation,
-- material deductions, wallet and discount calculations in one transaction.
do $patch$
declare d text; n text;
begin
 d:=pg_get_functiondef('private.stock_for(uuid,text,xid8)'::regprocedure);
 n:=replace(d, $a$'partnerItems', (select$a$, $b$'partnerPrices', (select coalesce(jsonb_agg(r.data order by r.id),'[]'::jsonb)
   from public.stock_records r where r.shop_id=p_shop and r.collection='partnerPrices' and (p_since is null or r.sync_xid>=p_since)),
   'partnerItems', (select$b$);
 if d=n then raise exception 'Missing partner download'; end if;
 execute n;

 d:=pg_get_functiondef('public.apply_partner_event(uuid,jsonb)'::regprocedure);
 n:=replace(d, $a$  select * into item from public.stock_records$a$, $b$  if k='partner.price_saved' then
   perform private.save_partner_price(p_shop,d,lvl,me);
   insert into public.ledger_events(shop_id,id,actor_id,payload) values(p_shop,e,me,p_event);
   return;
  end if;
  select * into item from public.stock_records$b$);
 if d=n then raise exception 'Missing partner save'; end if;
 execute n;

 d:=pg_get_functiondef('public.apply_checkout_event(uuid,jsonb)'::regprocedure);
 n:=replace(d,' pk jsonb;', ' fixed_rate jsonb; pk jsonb;');
 n:=replace(n,'perform private.check_partner_sale(p_shop,line,c);',$x$perform private.check_partner_sale(p_shop,line,c);
  fixed_rate:=private.partner_rate(p_shop,c,line);
  if fixed_rate->>'id' is distinct from line->>'partnerPriceId' then
    raise exception 'Partner price changed. Review checkout.' using errcode='PT409'; end if;$x$);
 n:=replace(n,$x$calculated:=(line->'templateSnapshot'->'price'->>'amount')::numeric;$x$,
   $x$calculated:=coalesce(round((fixed_rate->>'price')::numeric*q),(line->'templateSnapshot'->'price'->>'amount')::numeric);$x$);
 n:=replace(n,'svc.price:=round(calculated/q);',$x$svc.price:=coalesce((fixed_rate->>'price')::bigint,round(calculated/q));$x$);
 n:=replace(n,$x$svc:=private.list_service(p_shop,private.branch_service(p_shop,svc),line->>'priceList',(line->>'quantity')::numeric);$x$,
   $x$svc:=private.branch_service(p_shop,svc);
   if fixed_rate is null then svc:=private.list_service(p_shop,svc,line->>'priceList',(line->>'quantity')::numeric);
   else svc.price:=(fixed_rate->>'price')::bigint;svc.custom_price:=false;svc.price_tiers:='[]';svc.pack_prices:='[]';end if;$x$);
 n:=replace(n,$x$if lvl=1 and line ? 'templateSnapshot' and (net<$x$,
   $x$if lvl=1 and line ? 'templateSnapshot' and (fixed_rate is null or disc>0) and (net<$x$);
 if strpos(n,'fixed_rate jsonb')=0 or strpos(n,'fixed_rate:=private.partner_rate')=0 or strpos(n,'calculated:=coalesce(round((fixed_rate')=0
   or strpos(n,'svc.price:=coalesce((fixed_rate')=0 or strpos(n,'if fixed_rate is null then svc')=0 or strpos(n,'fixed_rate is null or disc')=0
 then raise exception 'Checkout pricing has changed';end if;
 execute n;
end $patch$;
