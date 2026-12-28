-- Re-check of #351 (27 Dec 2026): a branch's own items are sold there and at every branch whose
-- catalogue comes through it, not only when it is the last source. Before, with Zoo Road ← Kid shop ←
-- Stand, the Stand could not sell the Kid shop's own items. The app's branches.mjs soldAt matches this.

-- The branches a branch's catalogue comes through: itself first, the source last.
create or replace function private.catalogue_path(locations jsonb, location text) returns text[]
language plpgsql immutable set search_path='' as $f$
declare node jsonb; path text[] := array[location]; source_id text;
begin
  loop
    select x into node from jsonb_array_elements(coalesce(locations,'[]')) x where x->>'id'=path[cardinality(path)];
    exit when node is null or node->>'sells' is distinct from 'inherit';
    source_id := nullif(node->>'inheritFrom','');
    if source_id is null or source_id = any(path) then raise exception 'Choose a parent catalogue.'; end if;
    path := path || source_id;
  end loop;
  return path;
end $f$;
revoke all on function private.catalogue_path(jsonb,text) from public,anon,authenticated;

do $mig$
declare src text; out text;
begin
  src := pg_get_functiondef('private.assert_sold_here(uuid,public.services)'::regprocedure);
  out := replace(src,
    $a$  if s.owner_branch is not null and s.owner_branch <> coalesce(private.request_branch(p_shop), 'main')
     and s.owner_branch <> source_id then$a$,
    $b$  if s.owner_branch is not null
     and s.owner_branch <> all(private.catalogue_path(locations,coalesce(private.request_branch(p_shop),'main'))) then$b$);
  if out = src then raise exception 'assert_sold_here changed; review the catalogue path migration'; end if;
  execute out;
end $mig$;
