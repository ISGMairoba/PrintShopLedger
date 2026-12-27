-- Audit H1 (27 Dec 2026): each sale keeps who owned its item when it was sold, so changing an item's
-- owner never moves past sales to another branch in reports.
-- * New sales: metadata.itemOwner = the owner at the time of the sale ('main' = the business), worked
--   out here from the recorded owner changes. A sale made offline and sent later gets the owner of when
--   it was made. What a device sends is never used.
-- * Corrected to another item: the new item's owner at the time of the sale. Any other change keeps it.
-- * Existing sales: marked only when it can be proved. Items could not belong to a branch before
--   25 Dec 2026, 20:00 (Lagos), so older sales need no mark. A later one is marked when nothing but
--   recorded changes ever touched its item. Otherwise it stays without one, and reports say "Owner not
--   recorded" instead of guessing.
-- The app's branches.mjs itemOwnerAtSale matches this.

-- Who owned an item at a moment ('main' = the business); null when there is no such item.
create or replace function private.item_owner_at(p_shop uuid, p_service text, p_at timestamptz) returns text
language sql stable security definer set search_path to '' as $f$
  select coalesce(case when c.id is null then s.owner_branch else c.from_owner end, 'main')
  from public.services s
  left join lateral (select o.id, o.from_owner from public.service_owner_changes o
    where o.shop_id = p_shop and o.service_id = s.id and o.changed_at > p_at order by o.changed_at limit 1) c on true
  where s.shop_id = p_shop and s.id::text = p_service
$f$;
revoke all on function private.item_owner_at(uuid,text,timestamptz) from public, anon, authenticated;

create or replace function private.stamp_item_owner() returns trigger
language plpgsql security definer set search_path to '' as $f$
declare who text;
begin
  if tg_op = 'INSERT' or (new.metadata->>'serviceId') is distinct from (old.metadata->>'serviceId') then
    who := private.item_owner_at(new.shop_id, new.metadata->>'serviceId', new.created_at);
  else
    who := old.metadata->>'itemOwner';
  end if;
  new.metadata := (new.metadata - 'itemOwner') || case when who is null then '{}'::jsonb else jsonb_build_object('itemOwner', who) end;
  return new;
end $f$;
revoke all on function private.stamp_item_owner() from public, anon, authenticated;

-- Marks the existing sales that can be proved; returns how many. An item changed only by recorded
-- changes has version 1 + (its edits, archives, restores and looks) + (its recorded owner changes);
-- an owner change made before they were recorded leaves the version one higher.
create or replace function private.mark_past_item_owners() returns integer
language plpgsql security definer set search_path to '' as $f$
declare n integer; was text := current_setting('session_replication_role');
begin
  perform set_config('session_replication_role', 'replica', true);
  with proven as (
    select s.shop_id, s.id from public.services s
     where s.version = 1
       + (select count(*) from public.ledger_events e where e.shop_id = s.shop_id and e.payload->>'kind' like 'service.%'
            and e.payload->>'kind' <> 'service.created' and e.payload->'data'->>'id' = s.id::text)
       + (select count(*) from public.service_owner_changes o where o.shop_id = s.shop_id and o.service_id = s.id))
  update public.jobs j set metadata = j.metadata || jsonb_build_object('itemOwner', private.item_owner_at(j.shop_id, j.metadata->>'serviceId', j.created_at)),
    sync_xid = pg_current_xact_id()
  from proven p, public.business_settings b
  where j.shop_id = p.shop_id and j.metadata->>'serviceId' = p.id::text and not j.metadata ? 'itemOwner'
    and j.created_at >= '2026-12-25 20:00+01'
    and b.shop_id = j.shop_id and jsonb_array_length(case when jsonb_typeof(b.settings->'branches') = 'array' then b.settings->'branches' else '[]' end) > 1;
  get diagnostics n = row_count;
  perform set_config('session_replication_role', was, true);
  return n;
end $f$;
revoke all on function private.mark_past_item_owners() from public, anon, authenticated;
select private.mark_past_item_owners();

drop trigger if exists stamp_item_owner on public.jobs;
create trigger stamp_item_owner before insert or update of metadata on public.jobs
  for each row execute function private.stamp_item_owner();
