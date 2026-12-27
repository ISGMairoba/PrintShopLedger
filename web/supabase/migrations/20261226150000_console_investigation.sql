-- All filters are applied before the report limit. These are console-only reads.
create or replace function public.console_devices_page(p_shop uuid default null, p_state text default '', p_query text default '', p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare result jsonb;
begin
  perform private.require_console();
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then raise exception 'Invalid page.'; end if;
  with classified as (
    select d.*, s.name as business, coalesce(pr.n,0) as problems,
      d.sign_out_requested_at is not null and (d.signed_out_at is null or d.signed_out_at < d.sign_out_requested_at) as sign_pending,
      d.fresh_copy_requested_at is not null and (d.fresh_copy_done_at is null or d.fresh_copy_done_at < d.fresh_copy_requested_at) as fresh_pending,
      case when d.sign_out_requested_at is not null and (d.signed_out_at is null or d.signed_out_at < d.sign_out_requested_at) then 3
           when d.sign_out_requested_at is not null and d.signed_out_at is not null then 7
           when d.sync_failures > 0 then 1
           when d.last_seen <= now()-interval '1 day' and d.pending+d.held>0 then 2
           when d.last_seen <= now()-interval '7 days' then 8
           when d.last_seen <= now()-interval '1 day' then 6
           when d.last_seen > now()-interval '15 minutes' then 4 else 5 end as priority
    from public.devices d join public.shops s on s.id=d.shop_id
    left join lateral (select count(*) as n from public.device_problems p where p.shop_id=d.shop_id and p.device_id=d.id and p.resolved_at is null) pr on true
    where p_shop is null or d.shop_id=p_shop
  ), matched as (
    select * from classified d where
      (coalesce(p_state,'')='' or case p_state
        when 'attention' then d.sync_failures>0 or d.pending+d.held>0 or d.problems>0
        when 'failing' then d.sync_failures>0
        when 'unsent' then d.pending+d.held>0
        when 'problems' then d.problems>0
        when 'quiet' then d.last_seen <= now()-interval '1 day'
        when 'active' then d.priority=4
        when 'requests' then d.sign_pending or d.fresh_pending
        else false end)
      and not exists (select 1 from regexp_split_to_table(lower(trim(coalesce(p_query,''))), '\s+') w
        where w<>'' and strpos(lower(concat_ws(' ',d.name,d.business,d.user_label,d.app_version,d.id::text,d.sync_error)),w)=0)
  ), page as (
    select * from matched order by priority,last_seen desc,shop_id,id offset p_offset limit p_limit
  )
  select jsonb_build_object('count',(select count(*) from matched),'rows',coalesce((select jsonb_agg(
    jsonb_build_object('id',d.id,'shopId',d.shop_id,'business',d.business,'name',d.name,'userLabel',d.user_label,'appVersion',d.app_version,
      'pending',d.pending,'held',d.held,'lastSynced',d.last_synced,'history',d.history,'firstSeen',d.first_seen,'lastSeen',d.last_seen,
      'signOutRequestedAt',d.sign_out_requested_at,'signedOutAt',d.signed_out_at,'syncFailures',d.sync_failures,'syncFailedAt',d.sync_failed_at,
      'syncError',d.sync_error,'freshCopyRequestedAt',d.fresh_copy_requested_at,'freshCopyDoneAt',d.fresh_copy_done_at,'openProblems',d.problems)
      order by d.priority,d.last_seen desc,d.shop_id,d.id) from page d),'[]'::jsonb)) into result;
  return result;
end $$;
revoke all on function public.console_devices_page(uuid,text,text,integer,integer) from public, anon;
grant execute on function public.console_devices_page(uuid,text,text,integer,integer) to authenticated;

-- Keep the business page's existing API, adding an exact count rather than counting a truncated problem report.
create or replace function public.console_devices(p_shop uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform private.require_console();
  return coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'userLabel',d.user_label,
    'appVersion',d.app_version,'pending',d.pending,'held',d.held,'lastSynced',d.last_synced,
    'history',d.history,'firstSeen',d.first_seen,'lastSeen',d.last_seen,'signOutRequestedAt',d.sign_out_requested_at,
    'signedOutAt',d.signed_out_at,'syncFailures',d.sync_failures,'syncFailedAt',d.sync_failed_at,'syncError',d.sync_error,
    'freshCopyRequestedAt',d.fresh_copy_requested_at,'freshCopyDoneAt',d.fresh_copy_done_at,
    'openProblems',(select count(*) from public.device_problems p where p.shop_id=d.shop_id and p.device_id=d.id and p.resolved_at is null))
    order by d.last_seen desc) from public.devices d where d.shop_id=p_shop),'[]'::jsonb);
end $$;

create or replace function public.console_problems_page(p_shop uuid default null, p_device uuid default null, p_open boolean default true,
  p_kind text default '', p_query text default '', p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare result jsonb;
begin
  perform private.require_console();
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then raise exception 'Invalid page.'; end if;
  with matched as (
    select p.*,s.name as business,coalesce(d.name,'') as device
    from public.device_problems p join public.shops s on s.id=p.shop_id
    left join public.devices d on d.shop_id=p.shop_id and d.id=p.device_id
    where (p_shop is null or p.shop_id=p_shop) and (p_device is null or p.device_id=p_device)
      and (not coalesce(p_open,true) or p.resolved_at is null) and (coalesce(p_kind,'')='' or p.kind=p_kind)
      and not exists (select 1 from regexp_split_to_table(lower(trim(coalesce(p_query,''))), '\s+') w
        where w<>'' and strpos(lower(concat_ws(' ',p.message,p.kind,p.user_label,p.app_version,p.detail->>'path',s.name,d.name)),w)=0)
  ), page as (
    select * from matched order by last_at desc,id desc offset p_offset limit p_limit
  )
  select jsonb_build_object('count',(select count(*) from matched),'rows',coalesce((select jsonb_agg(jsonb_build_object(
    'id',p.id,'shopId',p.shop_id,'business',p.business,'deviceId',p.device_id,'device',p.device,'kind',p.kind,
    'message',p.message,'detail',p.detail,'userLabel',p.user_label,'appVersion',p.app_version,'count',p.count,
    'firstAt',p.first_at,'lastAt',p.last_at,'resolvedAt',p.resolved_at,
    'resolvedBy',(select c.name from private.console_members c where c.user_id=p.resolved_by)) order by p.last_at desc,p.id desc) from page p),'[]'::jsonb)) into result;
  return result;
end $$;
revoke all on function public.console_problems_page(uuid,uuid,boolean,text,text,integer,integer) from public, anon;
grant execute on function public.console_problems_page(uuid,uuid,boolean,text,text,integer,integer) to authenticated;

create or replace function public.console_activity_page(p_shop uuid default null, p_device uuid default null, p_actor text default '', p_kind text default '',
  p_query text default '', p_labels jsonb default '{}'::jsonb, p_from date default null, p_to date default null, p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare result jsonb;
begin
  perform private.require_console();
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then raise exception 'Invalid page.'; end if;
  if p_from>p_to then raise exception 'Choose a valid activity date range.'; end if;
  with matched as (
    select a.*,s.name as business from public.console_actions a left join public.shops s on s.id=a.shop_id
    where (p_shop is null or a.shop_id=p_shop)
      and (p_device is null or (a.action like 'device.%' and a.details->>'id'=p_device::text))
      and (coalesce(p_actor,'')='' or a.actor_name=p_actor) and (coalesce(p_kind,'')='' or split_part(a.action,'.',1)=p_kind)
      and (p_from is null or a.at >= (p_from::timestamp at time zone 'Africa/Lagos'))
      and (p_to is null or a.at < ((p_to+1)::timestamp at time zone 'Africa/Lagos'))
      and not exists (select 1 from regexp_split_to_table(lower(trim(coalesce(p_query,''))), '\s+') w
        where w<>'' and strpos(lower(concat_ws(' ',a.action,p_labels->>a.action,a.reason,s.name,a.actor_name,a.details::text)),w)=0)
  ), page as (
    select * from matched order by at desc,id desc offset p_offset limit p_limit
  )
  select jsonb_build_object('count',(select count(*) from matched),'rows',coalesce((select jsonb_agg(jsonb_build_object(
      'id',a.id,'shopId',a.shop_id,'business',a.business,'actorName',a.actor_name,'action',a.action,'reason',a.reason,'details',a.details,'at',a.at)
      order by a.at desc,a.id desc) from page a),'[]'::jsonb),
    'actors',coalesce((select jsonb_agg(x.actor_name order by x.actor_name) from (select distinct actor_name from public.console_actions where actor_name<>'') x),'[]'::jsonb),
    'kinds',coalesce((select jsonb_agg(x.kind order by x.kind) from (select distinct split_part(action,'.',1) as kind from public.console_actions) x),'[]'::jsonb)) into result;
  return result;
end $$;
revoke all on function public.console_activity_page(uuid,uuid,text,text,text,jsonb,date,date,integer,integer) from public, anon;
grant execute on function public.console_activity_page(uuid,uuid,text,text,text,jsonb,date,date,integer,integer) to authenticated;
