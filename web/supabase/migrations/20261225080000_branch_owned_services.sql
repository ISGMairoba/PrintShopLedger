-- Branch services, stage 1 (plans/branch-services.md, issue #320 §6): who owns and changes an item.
--
-- An item is shared (owner_branch null: every item made before this) or owned by the branch it was
-- made at. A shared item is changed by the General Manager / Developer, or from the main branch;
-- a branch's own item by that branch, or by the General Manager / Developer. Others can still set
-- their branch's price, or duplicate the item to make their own. A branch's own item is sold only
-- at that branch and at branches whose catalogue comes from it.

alter table public.services add column if not exists owner_branch text;

-- Made at a branch other than main by someone below General Manager: the branch's own item.
create or replace function private.owner_where_added() returns trigger
language plpgsql security definer set search_path to '' as $f$
begin
  if new.payload->>'kind' <> 'service.created' or coalesce(new.branch_id, 'main') = 'main' then return null; end if;
  if exists (select 1 from public.shop_members m where m.shop_id = new.shop_id and m.user_id = new.actor_id and m.rank >= 4) then
    return null;
  end if;
  update public.services set owner_branch = new.branch_id
   where shop_id = new.shop_id and id = (new.payload->'data'->>'id')::uuid and owner_branch is null;
  return null;
end $f$;
revoke all on function private.owner_where_added() from public, anon, authenticated;
drop trigger if exists owner_where_added on public.ledger_events;
create trigger owner_where_added after insert on public.ledger_events
  for each row execute function private.owner_where_added();

-- The branch's name for messages ('the business' for a shared item).
create or replace function private.owner_name(p_shop uuid, p_owner text) returns text
language sql stable security definer set search_path to '' as $f$
  select case when p_owner is null then 'the business'
    else coalesce((select x->>'name' from public.business_settings b, jsonb_array_elements(coalesce(b.settings->'branches', '[]')) x
                    where b.shop_id = p_shop and x->>'id' = p_owner), 'another branch') end
$f$;

-- A change to an existing item comes from someone allowed to change it.
create or replace function private.assert_service_editor(p_shop uuid, p_event jsonb) returns void
language plpgsql security definer set search_path to '' as $f$
declare s record; here text;
begin
  if p_event->>'kind' = 'service.created' then return; end if;
  select id, description, owner_branch into s from public.services
   where shop_id = p_shop and id::text = p_event->'data'->>'id';
  if s.id is null then return; end if;
  if exists (select 1 from public.shop_members m where m.shop_id = p_shop and m.user_id = auth.uid() and m.rank >= 4) then
    return;
  end if;
  here := coalesce(private.request_branch(p_shop), 'main');
  if coalesce(s.owner_branch, 'main') <> here then
    raise exception '% belongs to %. Set this branch''s price, or duplicate it to make your own.',
      s.description, private.owner_name(p_shop, s.owner_branch) using errcode = 'PT409';
  end if;
end $f$;
revoke all on function private.owner_name(uuid,text), private.assert_service_editor(uuid,jsonb) from public, anon;
grant execute on function private.owner_name(uuid,text), private.assert_service_editor(uuid,jsonb) to authenticated;

do $mig$
declare fn text; src text; out text;
begin
  foreach fn in array array['public.apply_service_event(uuid,jsonb)', 'public.apply_service_display_event(uuid,jsonb)'] loop
    src := pg_get_functiondef(fn::regprocedure);
    out := regexp_replace(src,
      E'(if private\\.already_applied\\(p_shop, p_event\\) then return; end if;)',
      E'\\1\n  perform private.assert_service_editor(p_shop, p_event);');
    if out = src then raise exception '% changed; review the branch services migration', fn; end if;
    execute out;
  end loop;

  -- Sold only at the owning branch and branches whose catalogue comes from it.
  src := pg_get_functiondef('private.assert_sold_here(uuid,public.services)'::regprocedure);
  out := regexp_replace(src,
    E'(source_id\\s*:=\\s*private\\.catalogue_source\\(locations,\\s*coalesce\\(private\\.request_branch\\(p_shop\\),\\s*''main''\\)\\);)',
    E'\\1\n  if s.owner_branch is not null and s.owner_branch <> coalesce(private.request_branch(p_shop), ''main'')\n'
    || E'     and s.owner_branch <> source_id then\n'
    || E'    raise exception ''% is sold only at %'', s.description, private.owner_name(p_shop, s.owner_branch) using errcode = ''PT409'';\n'
    || E'  end if;');
  if out = src then raise exception 'assert_sold_here changed; review the branch services migration'; end if;
  execute out;

  -- Devices receive who owns each item.
  foreach fn in array array['public.get_ledger(uuid)', 'public.get_ledger_changes(uuid,text,boolean)',
      'public.get_ledger_before_branch_customers(uuid)'] loop
    src := pg_get_functiondef(fn::regprocedure);
    out := regexp_replace(src, E'(''soldAt'',\\s*coalesce\\((s\\.)?sold_at,\\s*''\\[\\]''::jsonb\\))',
      E'\\1,''ownerBranch'',\\2owner_branch');
    if out = src then raise exception '% changed; review the branch services migration', fn; end if;
    execute out;
  end loop;
end $mig$;

-- General Manager / Developer: make a branch's item shared (p_branch null), or give an item to a branch.
create or replace function public.set_service_owner(p_shop uuid, p_service uuid, p_branch text, p_reason text)
returns void language plpgsql security definer set search_path to '' as $f$
declare s record;
begin
  if not exists (select 1 from public.shop_members m where m.shop_id = p_shop and m.user_id = auth.uid() and m.rank >= 4) then
    raise exception 'Only the General Manager can change who owns an item.' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason.'; end if;
  select * into s from public.services where shop_id = p_shop and id = p_service for update;
  if s.id is null then raise exception 'Service not found'; end if;
  if p_branch is not null and not exists (select 1 from public.business_settings b,
      jsonb_array_elements(coalesce(b.settings->'branches', '[]')) x
      where b.shop_id = p_shop and x->>'id' = p_branch and coalesce(x->>'kind', 'branch') <> 'store'
        and p_branch <> 'main') then
    raise exception 'Choose a branch other than the main one.';
  end if;
  update public.services set owner_branch = p_branch,
    sold_at = case when p_branch is null then sold_at else jsonb_build_array(p_branch) end,
    version = version + 1, modified_by = auth.uid(), modified_at = now()
   where shop_id = p_shop and id = p_service;
end $f$;
revoke all on function public.set_service_owner(uuid,uuid,text,text) from public, anon;
grant execute on function public.set_service_owner(uuid,uuid,text,text) to authenticated;
