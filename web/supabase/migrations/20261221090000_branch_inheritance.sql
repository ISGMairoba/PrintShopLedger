-- Existing businesses remain the organisation. No transaction or location IDs move.
-- Use the existing groups and permissions for the trading name and Main overrides.
create or replace function private.branch_setting_groups() returns table (grp text, tab text, keys text[])
language sql immutable set search_path to '' as $f$
  values ('profile', 'Profile & logo', array['businessName','address','phones','email','website','socials','logo','logoVariants','logoUsage']),
         ('appearance', 'Appearance', array['primary','accent','theme','backgrounds','tiles']),
         ('receipts', 'Receipts', array['receipt','receiptPage','documents']),
         ('workflow', 'Dropdowns & workflow', array['options']),
         ('jobs', 'Jobs & payments', array['jobs','drawers','production','discounts']),
         ('words', 'Words', array['terms']),
         ('messages', 'Messages', array['messages']),
         ('periods', 'Default time frames', array['periods']),
         ('pricing', 'Pricing templates', array['pricing']),
         ('corrections', 'Corrections', array['corrections']),
         ('security', 'Security', array['security'])
$f$;

-- Build a root-first list for both validation and reads. A missing first id can
-- occur on a legacy shop with implicit Main. A missing parent is always invalid.
create or replace function private.branch_chain(branches jsonb, location text) returns text[]
language plpgsql immutable set search_path = '' as $f$
declare
  path text[] := '{}'; node jsonb; parent jsonb;
begin
  select b into node from jsonb_array_elements(branches) b where b->>'id'=location;
  while node is not null loop
    if location = any(path) or cardinality(path) >= 50 then
      raise exception 'Branch settings cannot form a loop.';
    end if;
    path := array_prepend(location,path);
    location := nullif(node->>'inheritFrom','');
    exit when location is null;
    select b into parent from jsonb_array_elements(branches) b where b->>'id'=location;
    if parent is null or parent->>'kind'='store' or node->>'kind'='store'
       or (coalesce((parent->>'archived')::boolean,false) and not coalesce((node->>'archived')::boolean,false)) then
      raise exception 'Choose an open sales branch as the settings source.';
    end if;
    node := parent;
  end loop;
  return path;
end $f$;
revoke all on function private.branch_chain(jsonb,text) from public,anon,authenticated;

create or replace function private.check_branch_settings() returns trigger
language plpgsql security definer set search_path = '' as $f$
declare s jsonb := new.settings->'branchSettings'; b jsonb; links jsonb; previous jsonb;
begin
  if tg_op='INSERT' or old.settings->'branches' is distinct from new.settings->'branches' then
    for b in select value from jsonb_array_elements(new.settings->'branches') where value ? 'inheritFrom' loop
      perform private.branch_chain(new.settings->'branches', b->>'id');
    end loop;
    select jsonb_object_agg(x->>'id',x->>'inheritFrom') into links
      from jsonb_array_elements(new.settings->'branches') x where x ? 'inheritFrom';
    if tg_op='UPDATE' then
      select jsonb_object_agg(x->>'id',x->>'inheritFrom') into previous
        from jsonb_array_elements(old.settings->'branches') x where x ? 'inheritFrom';
    end if;
    if links is distinct from previous and auth.uid() is not null and not exists (
      select 1 from public.shop_members m where m.shop_id=new.shop_id and m.user_id=auth.uid()
        and not m.archived and m.access_level >= 4) then
      raise exception 'Only a General Manager or Developer can change branch inheritance.';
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

-- Keep group/tab restrictions. Changes outside the caller's branch assignments
-- must not replace another location's customisations.
do $migration$
declare def text := pg_get_functiondef('public.save_business_settings'::regproc);
  anchor text := 'p_settings:=saved;';
begin
  if position(anchor in def)=0 then raise exception 'Settings save anchor missing'; end if;
  execute replace(def,anchor,$s$
    if lvl < 4 and saved ? 'branchSettings' then
      select settings->'branchSettings' into p_settings from public.business_settings where shop_id=p_shop;
      if exists (select 1 from (select jsonb_object_keys(p_settings) as id union
            select jsonb_object_keys(saved->'branchSettings')) ids
          where p_settings->ids.id is distinct from saved->'branchSettings'->ids.id
            and not private.works_in(p_shop,ids.id)) then
        raise exception 'You cannot change settings for an unassigned branch.';
      end if;
    end if;
    p_settings:=saved;
  $s$);
end $migration$;

create or replace function private.branch_settings(p_shop uuid, p_branch text) returns jsonb
language plpgsql stable security definer set search_path = '' as $f$
declare s jsonb; own jsonb; g record; k text; v jsonb; location text;
begin
  select settings into s from public.business_settings where shop_id=p_shop;
  s := coalesce(s,'{}');
  if coalesce(s->'branchSettings','{}') = '{}'::jsonb then return s; end if;
  foreach location in array private.branch_chain(s->'branches',coalesce(p_branch,'main')) loop
    own := s->'branchSettings'->location;
    continue when own is null;
    for g in select * from private.branch_setting_groups() loop
      foreach k in array g.keys loop
        v := own->g.grp->k;
        continue when v is null or v='null'::jsonb;
        if k='options' then v := v || jsonb_build_object('paymentMethods',s->'options'->'paymentMethods'); end if;
        if k='pricing' then v := coalesce(s->'pricing','{}') || v; end if;
        s := jsonb_set(s,array[k],v);
      end loop;
    end loop;
  end loop;
  return s;
end $f$;
revoke all on function private.branch_settings(uuid,text) from public,anon,authenticated;
