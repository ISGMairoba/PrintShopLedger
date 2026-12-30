-- Audit H2 and H3 (27 Dec 2026): changing who owns an item (Services → Owner).
-- * Every branch that sells the item keeps selling it, unless the General Manager chooses other
--   branches. Before, giving an item to a branch removed it from all the others.
-- * Each change is recorded in full: owner and selling branches before and after, who, when and why.
--   Before, the reason was asked for and thrown away.
-- * get_item_history: an item's recorded changes with its owner changes, for its History.
-- The app's branches.mjs soldAt and ownerChange match this.

create table if not exists public.service_owner_changes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id),
  service_id uuid not null,
  from_owner text,
  to_owner text,
  sold_before jsonb not null,
  sold_after jsonb not null,
  reason text not null,
  changed_by uuid not null,
  changed_by_label text not null default '',
  changed_at timestamptz not null default clock_timestamp()
);
create index if not exists service_owner_changes_item on public.service_owner_changes(shop_id, service_id, changed_at);
alter table public.service_owner_changes enable row level security;
revoke all on public.service_owner_changes from public, anon, authenticated;
-- An item's own events, for its history.
create index if not exists ledger_events_item on public.ledger_events(shop_id, (payload->'data'->>'id'), received_at)
  where payload->>'kind' like 'service.%';

-- Whether a branch sells an item. An owned item: at its owner, at the branches it was kept at
-- (sold_at), and at every branch whose catalogue comes through one of them.
create or replace function private.sells_item(locations jsonb, location text, owner text, sold jsonb) returns boolean
language plpgsql immutable set search_path='' as $f$
declare path text[] := private.catalogue_path(locations, location); source_id text := path[cardinality(path)];
begin
  if owner is not null then
    return owner = any(path) or exists(select 1 from unnest(path) b where coalesce(sold ? b,false));
  end if;
  return coalesce(sold ? source_id,false)
    or not exists(select from jsonb_array_elements(coalesce(locations,'[]')) x where x->>'id'=source_id and x->>'sells'='chosen');
end $f$;
-- The open branches that sell it, in the order of the settings.
create or replace function private.selling_branches(locations jsonb, owner text, sold jsonb) returns text[]
language sql immutable set search_path='' as $f$
  select coalesce(array_agg(x->>'id' order by n),'{}') from jsonb_array_elements(coalesce(locations,'[]')) with ordinality l(x,n)
   where x->>'kind' is distinct from 'store' and not coalesce((x->>'archived')::boolean,false)
     and private.sells_item(locations, x->>'id', owner, sold)
$f$;
revoke all on function private.sells_item(jsonb,text,text,jsonb), private.selling_branches(jsonb,text,jsonb) from public,anon,authenticated;

create or replace function private.assert_sold_here(p_shop uuid, s public.services) returns void
language plpgsql security definer set search_path='' as $f$
declare locations jsonb; here text := coalesce(private.request_branch(p_shop),'main');
begin
  if s.id is null then return; end if;
  select settings->'branches' into locations from public.business_settings where shop_id=p_shop;
  if private.sells_item(locations, here, s.owner_branch, s.sold_at) then return; end if;
  if s.owner_branch is not null then
    raise exception '% belongs to % and is not sold at this branch', s.description, private.owner_name(p_shop, s.owner_branch) using errcode='PT409';
  end if;
  raise exception '% is not sold at this branch', s.description using errcode='PT409';
end $f$;

-- p_sold_at: the branches that sell it besides the new owner; left out (or from an older app), those
-- that sell it now. p_version: the version the preview was made from.
drop function if exists public.set_service_owner(uuid,uuid,text,text);
create or replace function public.set_service_owner(p_shop uuid, p_service uuid, p_branch text, p_reason text,
  p_sold_at text[] default null, p_version integer default null)
returns void language plpgsql security definer set search_path to '' as $f$
declare s public.services%rowtype; locations jsonb; before text[]; picks text[]; saved jsonb; label text;
begin
  if not exists (select 1 from public.shop_members m where m.shop_id = p_shop and m.user_id = auth.uid() and not m.archived and m.rank >= 4) then
    raise exception 'Only the General Manager can change who owns an item.' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) not between 3 and 300 then raise exception 'Give a reason (3 to 300 characters).'; end if;
  select b.settings->'branches' into locations from public.business_settings b where b.shop_id = p_shop;
  select * into s from public.services where shop_id = p_shop and id = p_service for update;
  if s.id is null then raise exception 'Service not found'; end if;
  if p_version is not null and p_version <> s.version then
    raise exception 'This item changed since you opened it. Sync, then check who sells it again.' using errcode = 'PT409';
  end if;
  if p_branch is not null and not exists (select 1 from jsonb_array_elements(coalesce(locations, '[]')) x
      where x->>'id' = p_branch and coalesce(x->>'kind', 'branch') <> 'store' and p_branch <> 'main'
        and not coalesce((x->>'archived')::boolean, false)) then
    raise exception 'Choose a branch other than the main one.';
  end if;
  if exists (select 1 from unnest(p_sold_at) b where not exists (select 1 from jsonb_array_elements(coalesce(locations, '[]')) x
      where x->>'id' = b and coalesce(x->>'kind', 'branch') <> 'store' and not coalesce((x->>'archived')::boolean, false))) then
    raise exception 'Choose selling branches from the list.';
  end if;
  before := private.selling_branches(locations, s.owner_branch, s.sold_at);
  -- Not listed: a branch already covered by the new owner or by a selling branch above it.
  picks := coalesce(p_sold_at, array(select b from unnest(before) with ordinality l(b, n)
    where not exists (select 1 from unnest((private.catalogue_path(locations, b))[2:]) x where x = any(before) or x = p_branch) order by n));
  select coalesce(jsonb_agg(distinct b), '[]') into saved from (
    select b from unnest(picks) b where b is distinct from p_branch
    union all
    -- Closed branches keep their choice for when they open again.
    select x->>'id' from jsonb_array_elements(coalesce(locations, '[]')) x
     where coalesce((x->>'archived')::boolean, false) and s.sold_at ? (x->>'id')) k(b);
  select m.name into label from public.shop_members m where m.shop_id = p_shop and m.user_id = auth.uid();
  update public.services set owner_branch = p_branch, sold_at = saved,
    version = version + 1, modified_by = auth.uid(), modified_at = now()
   where shop_id = p_shop and id = p_service;
  insert into public.service_owner_changes(shop_id, service_id, from_owner, to_owner, sold_before, sold_after, reason, changed_by, changed_by_label)
  values (p_shop, p_service, s.owner_branch, p_branch, to_jsonb(before), to_jsonb(private.selling_branches(locations, p_branch, saved)),
    btrim(p_reason), auth.uid(), coalesce(label, ''));
end $f$;
revoke all on function public.set_service_owner(uuid,uuid,text,text,text[],integer) from public, anon;
grant execute on function public.set_service_owner(uuid,uuid,text,text,text[],integer) to authenticated;

-- Newest first, at most 200. Names and selling prices only: never costs.
create or replace function public.get_item_history(p_shop uuid, p_service uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
begin
  if not exists (select 1 from private.working_members where shop_id = p_shop and user_id = auth.uid() and not archived and access_level >= 2) then
    raise exception 'Business access denied' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(h.line order by h.at desc, h.n), '[]') from (
    select u.* from (
      select o.changed_at as at, 0 as n, jsonb_build_object('type', 'owner', 'at', o.changed_at, 'by', o.changed_by_label,
        'from', o.from_owner, 'to', o.to_owner, 'soldBefore', o.sold_before, 'soldAfter', o.sold_after, 'reason', o.reason) as line
      from public.service_owner_changes o where o.shop_id = p_shop and o.service_id = p_service
      union all
      select e.received_at, 1, jsonb_build_object('type', e.payload->>'kind', 'at', e.received_at,
        'by', coalesce((select m.name from public.shop_members m where m.shop_id = p_shop and m.user_id = e.actor_id), 'Someone no longer here'))
        || case when e.payload->>'kind' in ('service.created', 'service.updated')
             then jsonb_build_object('description', e.payload->'data'->'description', 'price', e.payload->'data'->'price') else '{}' end
      from public.ledger_events e where e.shop_id = p_shop and e.payload->>'kind' like 'service.%'
        and e.payload->'data'->>'id' = p_service::text
    ) u order by u.at desc limit 200) h);
end $f$;
revoke all on function public.get_item_history(uuid,uuid) from public, anon;
grant execute on function public.get_item_history(uuid,uuid) to authenticated;
