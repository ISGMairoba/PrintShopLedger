-- Opt-in only. Main remains unrestricted until its catalogue is explicitly selected.
-- Reuse branch_chain for link validation. Stop at the first independent catalogue.
create or replace function private.catalogue_source(locations jsonb, location text) returns text
language plpgsql immutable set search_path='' as $f$
declare node jsonb; path text[];
begin
  path := private.branch_chain(locations,location);
  while cardinality(path)>0 loop
    location := path[cardinality(path)];
    select x into node from jsonb_array_elements(locations) x where x->>'id'=location;
    exit when node->>'sells' is distinct from 'inherit';
    path := path[1:cardinality(path)-1];
    if cardinality(path)=0 then raise exception 'Choose a parent catalogue.'; end if;
  end loop;
  return location;
end $f$;
revoke all on function private.catalogue_source(jsonb,text) from public,anon,authenticated;

create or replace function private.assert_sold_here(p_shop uuid, s public.services) returns void
language plpgsql security definer set search_path='' as $f$
declare locations jsonb; source_id text;
begin
  if s.id is null then return; end if;
  select settings->'branches' into locations from public.business_settings where shop_id=p_shop;
  source_id := private.catalogue_source(locations,coalesce(private.request_branch(p_shop),'main'));
  if exists(select from jsonb_array_elements(locations) x where x->>'id'=source_id and x->>'sells'='chosen')
    and not coalesce(s.sold_at ? source_id,false) then
    raise exception '% is not sold at this branch', s.description using errcode='PT409';
  end if;
end $f$;

create or replace function private.check_branch_settings() returns trigger
language plpgsql security definer set search_path = '' as $f$
declare s jsonb := new.settings->'branchSettings'; b jsonb; links jsonb; previous jsonb;
begin
  if tg_op='INSERT' or old.settings->'branches' is distinct from new.settings->'branches' then
    if exists (select from jsonb_array_elements(new.settings->'branches') x
      where x->>'sells'='inherit' and (nullif(x->>'inheritFrom','') is null or x->>'kind'='store')) then
      raise exception 'Choose a parent catalogue.';
    end if;
    for b in select value from jsonb_array_elements(new.settings->'branches') where value ? 'inheritFrom' loop
      perform private.branch_chain(new.settings->'branches', b->>'id');
    end loop;
    select jsonb_object_agg(x->>'id',jsonb_build_array(x->>'inheritFrom',case when x->>'id'='main' then coalesce(x->>'sells','all') else coalesce(x->>'sells'='inherit',false)::text end)) into links
      from jsonb_array_elements(new.settings->'branches') x where x ? 'inheritFrom' or (x->>'id'='main' and x->>'sells'='chosen');
    if tg_op='UPDATE' then
      select jsonb_object_agg(x->>'id',jsonb_build_array(x->>'inheritFrom',case when x->>'id'='main' then coalesce(x->>'sells','all') else coalesce(x->>'sells'='inherit',false)::text end)) into previous
        from jsonb_array_elements(old.settings->'branches') x where x ? 'inheritFrom' or (x->>'id'='main' and x->>'sells'='chosen');
    end if;
    if links is distinct from previous and auth.uid() is not null and not exists (
      select 1 from public.shop_members m where m.shop_id=new.shop_id and m.user_id=auth.uid()
        and not m.archived and m.access_level >= 4) then
      raise exception 'Only a General Manager or Developer can change branch inheritance or catalogue mode.';
    end if;
  end if;
  if s is null then return new; end if;
  if jsonb_typeof(s) <> 'object' or octet_length(s::text) > 3000000
     or exists (select 1 from jsonb_each(s) e where e.key !~ '^(main|b-[a-z0-9]{6,20})$' or jsonb_typeof(e.value) <> 'object'
                or (e.value->'profile' ? 'businessName' and
                    (jsonb_typeof(e.value#>'{profile,businessName}') <> 'string'
                     or length(btrim(e.value#>>'{profile,businessName}')) not between 1 and 160))
                or exists (select 1 from jsonb_each(e.value) g
                           left join private.branch_setting_groups() bg on bg.grp = g.key
                           where bg.grp is null or jsonb_typeof(g.value) <> 'object'
                              or exists (select 1 from jsonb_object_keys(g.value) k where not (k = any(bg.keys)))))
  then raise exception 'Invalid branch settings'; end if;
  return new;
end $f$;
revoke all on function private.check_branch_settings() from public,anon,authenticated;

-- Whether a branch sells only chosen items.
create or replace function private.branch_sells_chosen(p_shop uuid, p_branch text) returns boolean
language sql stable security definer set search_path to '' as $f$
  select coalesce(p_branch is not null and exists (
    select 1 from public.business_settings b
    cross join lateral jsonb_array_elements(coalesce(b.settings->'branches', '[]'::jsonb)) br
    where b.shop_id = p_shop and br->>'id' = p_branch and br->>'sells' = 'chosen'), false)
$f$;
revoke all on function private.branch_sells_chosen(uuid, text) from public, anon, authenticated;

create or replace function public.set_branch_items(p_shop uuid, p_branch text, p_services uuid[]) returns integer
language plpgsql security definer set search_path to '' as $function$
declare n integer;
begin
  perform private.assert_chooses_items(p_shop);
  if p_branch is null or p_branch !~ '^(main|b-[a-z0-9]{6,20})$' then raise exception 'Choose a branch'; end if;
  if coalesce(cardinality(p_services), 0) > 5000 then raise exception 'Too many items'; end if;
  perform 1 from public.shops where id = p_shop for update;
  update public.services set sold_at = sold_at - p_branch
   where shop_id = p_shop and sold_at ? p_branch and not (id = any(coalesce(p_services, '{}')));
  update public.services set sold_at = sold_at || to_jsonb(p_branch)
   where shop_id = p_shop and id = any(coalesce(p_services, '{}')) and not sold_at ? p_branch;
  select count(*) into n from public.services where shop_id = p_shop and sold_at ? p_branch;
  return n;
end $function$;
revoke all on function public.set_branch_items(uuid, text, uuid[]) from public, anon;
grant execute on function public.set_branch_items(uuid, text, uuid[]) to authenticated;

create or replace function public.set_item_branches(p_shop uuid, p_service uuid, p_branches text[]) returns void
language plpgsql security definer set search_path to '' as $function$
declare list text[] := coalesce(p_branches, '{}');
begin
  perform private.assert_chooses_items(p_shop);
  if cardinality(list) > 50 or exists (select 1 from unnest(list) b where b !~ '^(main|b-[a-z0-9]{6,20})$') then
    raise exception 'Choose branches from the list';
  end if;
  -- The per-item editor omits linked and closed branches. Keep their dormant picks.
  update public.services s set sold_at = (
    select coalesce(jsonb_agg(distinct b),'[]'::jsonb) from (
      select unnest(list) as b
      union all
      select x->>'id' from public.business_settings cfg, jsonb_array_elements(cfg.settings->'branches') x
       where cfg.shop_id=p_shop and s.sold_at ? (x->>'id')
         and (x->>'sells' is distinct from 'chosen' or x->>'archived'='true')
    ) saved)
   where shop_id = p_shop and id = p_service;
  if not found then raise exception 'Item not found'; end if;
end $function$;
grant execute on function public.set_item_branches(uuid,uuid,text[]) to authenticated;
-- A new item from the General Manager or Developer carries where it is sold (data.soldAt: the
-- branches selling only chosen items that sell it). Items added by anyone else at such a branch
-- are sold there, as before.
create or replace function private.sold_where_added() returns trigger
language plpgsql security definer set search_path to '' as $function$
declare chosen jsonb := new.payload->'data'->'soldAt';
begin
  if new.payload->>'kind' <> 'service.created' then return null; end if;
  if jsonb_typeof(chosen) = 'array'
     and exists (select 1 from public.shop_members m where m.shop_id = new.shop_id and m.user_id = new.actor_id and m.rank >= 4) then
    update public.services set sold_at = (
        select coalesce(jsonb_agg(distinct b), '[]'::jsonb)
        from (select x from jsonb_array_elements_text(chosen) x limit 50) e(b)
        where b ~ '^(main|b-[a-z0-9]{6,20})$')
     where shop_id = new.shop_id and id = (new.payload->'data'->>'id')::uuid;
  elsif private.branch_sells_chosen(new.shop_id, coalesce(new.branch_id,'main')) then
    update public.services set sold_at = sold_at || to_jsonb(coalesce(new.branch_id,'main'))
     where shop_id = new.shop_id and id = (new.payload->'data'->>'id')::uuid and not sold_at ? coalesce(new.branch_id,'main');
  end if;
  return null;
end $function$;
