-- Audit T1 (27 Dec 2026): the server keeps the app's rules for a choice in a pricing template
-- (pricing-templates.mjs validateTemplate): at most one "none" option, each option its own value, and
-- each item once. A branch's own templates are now checked like the business's: before, the server
-- saved them unchecked.

create or replace function private.check_choice_options(v jsonb) returns void
language plpgsql immutable set search_path to '' as $f$
declare o jsonb := v->'options';
begin
  if v->>'kind' = 'material' and (select count(*) from jsonb_array_elements(o) x where not x ? 'serviceId') > 1 then
    raise exception '%: only one option can be "none".', v->>'label';
  end if;
  if (select count(distinct (x->>'value')::numeric) from jsonb_array_elements(o) x) < jsonb_array_length(o) then
    raise exception '%: each option needs its own value.', v->>'label';
  end if;
  if v->>'kind' = 'material' and exists (select 1 from jsonb_array_elements(o) x where x ? 'serviceId' group by x->>'serviceId' having count(*) > 1) then
    raise exception '%: choose a different item for each option.', v->>'label';
  end if;
end $f$;
revoke all on function private.check_choice_options(jsonb) from public, anon, authenticated;

do $mig$
declare fn text; src text; out text;
begin
  foreach fn in array array['private.check_pricing_templates()', 'private.check_one_template(jsonb)'] loop
    src := pg_get_functiondef(fn::regprocedure);
    -- After the loop that checks each option on its own.
    out := regexp_replace(src, '(raise exception ''Invalid template option'';end if;\s*end loop;)', E'\\1\n    perform private.check_choice_options(v);');
    if out = src then raise exception '% changed; review the one none migration', fn; end if;
    execute out;
  end loop;
end $mig$;

create or replace function private.check_branch_templates() returns trigger
language plpgsql security definer set search_path to '' as $f$
declare b record; t jsonb;
begin
  if new.settings->'branchSettings' is null
     or (tg_op = 'UPDATE' and new.settings->'branchSettings' is not distinct from old.settings->'branchSettings') then return new; end if;
  for b in select key, value #> '{pricing,pricing,templates}' as list from jsonb_each(new.settings->'branchSettings') loop
    continue when b.list is null or b.list = 'null'::jsonb;
    if jsonb_typeof(b.list) <> 'array' or jsonb_array_length(b.list) > 500 then raise exception 'Invalid branch templates'; end if;
    if (select count(distinct x->>'id') from jsonb_array_elements(b.list) x) < jsonb_array_length(b.list) then raise exception 'Invalid template identity'; end if;
    for t in select value from jsonb_array_elements(b.list) loop perform private.check_one_template(t); end loop;
  end loop;
  return new;
end $f$;
revoke all on function private.check_branch_templates() from public, anon, authenticated;
-- After check_branch_settings, which checks the shape first.
drop trigger if exists check_branch_templates on public.business_settings;
create trigger check_branch_templates before insert or update on public.business_settings
  for each row execute function private.check_branch_templates();
