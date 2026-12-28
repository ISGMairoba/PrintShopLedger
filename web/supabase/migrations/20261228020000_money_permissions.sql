-- Four separate money permissions (owner's decision, 27 Dec 2026): see costs, change costs, change
-- selling prices, see profit. General Manager and Developer always have all four. The ranks for each
-- are in settings.pricing (a branch can have its own):
--   auditRanks      who sees costs           (the setting there already was)
--   costEditRanks   who changes costs        (not set: whoever sees costs)
--   priceEditRanks  who changes prices       (not set: Admin and Manager, as before)
--   profitRanks     who sees profit          (not set: whoever sees costs, as before)
-- Changing a cost needs seeing it: nobody can overwrite a number they are not shown.
-- Working at every branch gives none of them. The app's money-rights.mjs works them out the same way.

create or replace function private.money_rights_of(p jsonb, r integer) returns jsonb
language sql immutable set search_path = '' as $f$
  select jsonb_build_object(
    'seeCosts', r >= 4 or v.see,
    'editCosts', r >= 4 or (r >= 2 and v.see and coalesce(p->'costEditRanks', v.seen) @> to_jsonb(r)),
    'editPrices', r >= 4 or (r >= 2 and coalesce(p->'priceEditRanks', '[2,3]') @> to_jsonb(r)),
    'seeProfit', r >= 4 or (r >= 1 and coalesce(p->'profitRanks', v.seen) @> to_jsonb(r)))
  from (select coalesce(p->'auditRanks', '[3]') seen,
               r >= 1 and coalesce(p->'auditRanks', '[3]') @> to_jsonb(r) see) v
$f$;

-- What a rank may do at one branch: the business's setting, then each branch's own down its chain.
create or replace function private.money_rights_at(s jsonb, p_branch text, r integer) returns jsonb
language plpgsql immutable set search_path = '' as $f$
declare p jsonb := coalesce(s->'pricing', '{}') - 'templates'; at text;
begin
  if s ? 'branchSettings' and jsonb_typeof(s->'branches') = 'array' then
    foreach at in array private.branch_chain(s->'branches', p_branch) loop
      p := p || coalesce(nullif(s #> array['branchSettings', at, 'pricing', 'pricing'], 'null'), '{}') - 'templates';
    end loop;
  end if;
  return private.money_rights_of(p, r);
end $f$;

-- What the signed-in person may do here. Someone who receives every branch's records has a right only
-- when every one of those branches gives it to their rank.
create or replace function private.money_rights(p_shop uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $f$
declare s jsonb; r integer; v record; out jsonb; one jsonb; b text;
begin
  select rank into r from private.working_members
   where shop_id = p_shop and user_id = auth.uid() and not archived and access_level > 0;
  if r is null then return private.money_rights_of('{"auditRanks":[],"priceEditRanks":[],"profitRanks":[]}', 0); end if;
  if r >= 4 then return private.money_rights_of('{}', r); end if;
  select settings into s from public.business_settings where shop_id = p_shop;
  s := coalesce(s, '{}');
  out := private.money_rights_at(s, coalesce(private.request_branch(p_shop), 'main'), r);
  select * into v from private.branch_view(p_shop);
  if v.has_branches and v.keep_branch is null then
    for b in select x->>'id' from jsonb_array_elements(s->'branches') x where not coalesce((x->>'archived')::boolean, false) loop
      one := private.money_rights_at(s, b, r);
      select jsonb_object_agg(k, (out->>k)::boolean and (one->>k)::boolean) into out from jsonb_object_keys(out) k;
    end loop;
  end if;
  return out;
end $f$;

revoke all on function private.money_rights_of(jsonb, integer), private.money_rights_at(jsonb, text, integer),
  private.money_rights(uuid) from public, anon, authenticated;
-- The downloads run as the signed-in person and ask for their rights.
grant execute on function private.money_rights(uuid) to authenticated;

-- Existing businesses keep what they have now. Until today a missing setting meant Admin and Manager;
-- from now on it means Manager and above, so it is written down for everyone already here.
update public.business_settings set settings = jsonb_set(settings, '{pricing}',
    coalesce(nullif(settings->'pricing', 'null'), '{"enabled":false,"maxTemplates":100,"templates":[]}') || '{"auditRanks":[2,3]}')
 where not coalesce(settings->'pricing', '{}') ? 'auditRanks';

-- Who may change the permissions, and keeping them when an older app saves without them.
create or replace function private.guard_money_permissions() returns trigger
language plpgsql security definer set search_path = '' as $f$
declare names text[] := array['auditRanks', 'costEditRanks', 'priceEditRanks', 'profitRanks']; k text; p jsonb;
begin
  if tg_op = 'UPDATE' and jsonb_typeof(new.settings->'pricing') = 'object' then
    foreach k in array names loop
      if old.settings->'pricing' ? k and not new.settings->'pricing' ? k then
        new.settings := jsonb_set(new.settings, array['pricing', k], old.settings->'pricing'->k);
      end if;
    end loop;
  end if;
  for p in select new.settings->'pricing' union all
           select e.value #> '{pricing,pricing}' from jsonb_each(coalesce(nullif(new.settings->'branchSettings', 'null'), '{}')) e loop
    foreach k in array names loop
      if p ? k and (jsonb_typeof(p->k) is distinct from 'array' or jsonb_array_length(p->k) > 3
          or exists (select 1 from jsonb_array_elements(p->k) r where r not in ('1', '2', '3'))
          or (select count(distinct r) from jsonb_array_elements(p->k) r) <> jsonb_array_length(p->k)) then
        raise exception 'Choose who may see and change costs, prices and profit from the list.';
      end if;
    end loop;
  end loop;
  if tg_op = 'UPDATE' and auth.uid() is not null
     and private.money_permissions(old.settings) is distinct from private.money_permissions(new.settings)
     and exists (select 1 from public.shop_members m where m.shop_id = new.shop_id and m.user_id = auth.uid() and m.rank < 4) then
    raise exception 'Only a General Manager or Developer can change who sees and changes costs, prices and profit.';
  end if;
  return new;
end $f$;

-- Every permission set in the settings, for the business and each branch.
create or replace function private.money_permissions(s jsonb) returns jsonb
language sql immutable set search_path = '' as $f$
  select coalesce(jsonb_object_agg(x.at || '.' || k.key, k.value), '{}') from (
    select '' at, s->'pricing' p union all
    select e.key, e.value #> '{pricing,pricing}' from jsonb_each(case when jsonb_typeof(s->'branchSettings') = 'object' then s->'branchSettings' else '{}' end) e
  ) x, jsonb_each(case when jsonb_typeof(x.p) = 'object' then x.p else '{}' end) k
  where k.key in ('auditRanks', 'costEditRanks', 'priceEditRanks', 'profitRanks')
$f$;
revoke all on function private.guard_money_permissions(), private.money_permissions(jsonb) from public, anon, authenticated;
drop trigger if exists a_money_permissions on public.business_settings;
create trigger a_money_permissions before insert or update of settings on public.business_settings
  for each row execute function private.guard_money_permissions();
