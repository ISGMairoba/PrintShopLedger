-- Batch size is planning information only. It never participates in checkout matching.
do $patch$
declare d text; n text;
begin
 d:=pg_get_functiondef('private.save_partner_price(uuid,jsonb,integer,uuid)'::regprocedure);
 n:=replace(d,$a$rec:=jsonb_build_object('id',key_id$a$,$b$
   if d ? 'batchSize' and (jsonb_typeof(d->'batchSize')<>'number'
      or (d->>'batchSize')::numeric not between 1 and 1000000
      or trunc((d->>'batchSize')::numeric)<>(d->>'batchSize')::numeric) then
     raise exception 'Enter a whole batch size from 1 to 1000000';
   end if;
   rec:=jsonb_build_object('batchSize',coalesce(d->'batchSize',old->'batchSize','1'::jsonb),'id',key_id$b$);
 if n=d then raise exception 'Partner price format changed';end if;
 execute n;

 -- Keep item terms behind the existing termsRank check and optimistic version check.
 d:=pg_get_functiondef('public.apply_team_event(uuid,jsonb)'::regprocedure);
 n:=replace(d,$a$if not private.team_person(p_shop, rid, false) then raise exception 'Choose someone on the Team'; end if;$a$,$b$
 if d ? 'stageRates' then
   if not coalesce((tw->>'commission')::boolean,false) or d->'commission' is distinct from 'null'::jsonb
     or jsonb_typeof(d->'stageRates') is distinct from 'object' or private.team_person(p_shop,rid,false) then
     raise exception 'Invalid stage commissions';
   end if;
   if not exists(select from public.services s where s.shop_id=p_shop and s.id=rid and not s.archived and not s.private)
      and not exists(select from jsonb_array_elements(private.branch_settings(p_shop,private.request_branch(p_shop))->'pricing'->'templates') t
        where t->>'id'=rid::text and t->>'archived'='false') then
     raise exception 'Choose an active service or template';
   end if;
   if (select count(*) from jsonb_each(d->'stageRates'))>100 or exists(
     select from jsonb_each(d->'stageRates') v where length(btrim(v.key)) not between 1 and 120
       or v.key in ('Added','Collected') or coalesce(v.value->>'basis','') not in ('stage','unit')
       or jsonb_typeof(v.value->'amount') is distinct from 'number'
       or (v.value->>'amount')::numeric not between 0 and 100000000000
       or (v.value->>'amount')::numeric<>trunc((v.value->>'amount')::numeric)
       or v.value - 'amount' - 'basis' <> '{}'::jsonb
   ) then raise exception 'Invalid stage commission amount or basis'; end if;
 elsif not private.team_person(p_shop, rid, false) then raise exception 'Choose someone on the Team'; end if;$b$);
 n:=replace(n,$a$insert into public.team_records(shop_id, collection, id, data) values (p_shop, 'teamTerms',$a$,
 $b$if d ? 'stageRates' then nxt:=nxt || jsonb_build_object('stageRates',d->'stageRates');end if;
 insert into public.team_records(shop_id, collection, id, data) values (p_shop, 'teamTerms',$b$);
 -- Never accept the pay rate from the person recording the work.
 n:=replace(n,$a$insert into public.team_records(shop_id, collection, id, data, branch_id) values (p_shop, 'workRecords',$a$,
 $b$if coalesce((tw->>'commission')::boolean,false) then
    select r.data->'stageRates'->(d->>'stage') into s from public.team_records r
      where r.shop_id=p_shop and r.collection='teamTerms' and r.id::text=j.metadata->>'serviceId';
    if s is not null then nxt:=nxt || jsonb_build_object('stageRate',s,'stageRated',true);end if;
 end if;
 insert into public.team_records(shop_id, collection, id, data, branch_id) values (p_shop, 'workRecords',$b$);
 n:=replace(n,$a$data - 'corrections' - 'id'$a$,$b$data - 'stageRate' - 'corrections' - 'id'$b$);
 if strpos(n,'Invalid stage commissions')=0 or strpos(n,'nxt || jsonb_build_object(''stageRates''')=0
    or strpos(n,'''stageRated'',true')=0 or strpos(n,'data - ''corrections'' - ''id''')>0 then raise exception 'Team event format changed'; end if;
 execute n;
 -- Keep pay out of other staff members' downloads, including correction history.
 d:=pg_get_functiondef('private.team_for(uuid,text,xid8)'::regprocedure);
 n:=replace(d,$a$jsonb_agg(r.data order by r.data->>'recordedAt', r.id)$a$,
 $b$jsonb_agg(case when coalesce((select n.lvl from private.notice_member(p_shop) n),0)>=(private.team_settings(p_shop)->>'termsRank')::int
    or r.data->'shares' @> jsonb_build_array(jsonb_build_object('personId',auth.uid()))
    then r.data else r.data - 'stageRate' end order by r.data->>'recordedAt', r.id)$b$);
 if n=d then raise exception 'Team download format changed';end if;
 execute n;
end $patch$;
