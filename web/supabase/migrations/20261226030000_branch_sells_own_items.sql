-- Audit 26 Dec 2026, B1: a branch always sells its own items, plus what it inherits. Before, a branch
-- whose catalogue comes from a branch that sells only chosen items refused its own new items.
-- An item owned by the branch's catalogue source is inherited and sold as well. The app's
-- branches.mjs soldAt does the same.
do $mig$
declare src text; out text;
begin
  src := pg_get_functiondef('private.assert_sold_here(uuid,public.services)'::regprocedure);
  out := replace(src,
    $a$  if exists(select from jsonb_array_elements(locations) x where x->>'id'=source_id and x->>'sells'='chosen')$a$,
    $b$  -- A branch's own items, and those of the branch its catalogue comes from, are sold here.
  if s.owner_branch is not null then return; end if;
  if exists(select from jsonb_array_elements(locations) x where x->>'id'=source_id and x->>'sells'='chosen')$b$);
  if out = src then raise exception 'assert_sold_here changed; review the branch own items migration'; end if;
  execute out;
end $mig$;
