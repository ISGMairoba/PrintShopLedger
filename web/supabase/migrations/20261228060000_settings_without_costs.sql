-- The business settings hold every pricing template, old ones and other branches' included. For a
-- business with private.hidden_costs on, someone who may not see costs reads them only through
-- get_business_settings: without archived templates, and without the templates of branches they don't
-- work at. (The templates in use at their branches stay: they are priced offline.) Nothing changes for a
-- business where it is off, or for people who see everything.

-- Asked before someone has chosen their branch (the settings say which there are), their rank there can't
-- be worked out: then everything is hidden, instead of the settings failing to open.
create or replace function private.hidden_money(p_shop uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $f$
declare r jsonb;
begin
  if not exists (select 1 from private.hidden_costs where shop_id = p_shop) then return null; end if;
  begin
    r := private.money_rights(p_shop);
  exception when insufficient_privilege then
    return '{"costs":true,"profit":true}';
  end;
  if (r->>'seeCosts')::boolean and (r->>'seeProfit')::boolean then return null; end if;
  return jsonb_build_object('costs', not (r->>'seeCosts')::boolean, 'profit', not (r->>'seeProfit')::boolean);
end $f$;

-- The branches in the settings, for the downloads and the shop list: they run as the signed-in person,
-- who may no longer read the settings row itself.
create or replace function private.branches_of(p_shop uuid) returns jsonb
language sql stable security definer set search_path = '' as $f$
  select coalesce(case when jsonb_typeof(b.settings->'branches') = 'array' then b.settings->'branches' end, '[]')
    from public.business_settings b where b.shop_id = p_shop and public.is_shop_member(p_shop)
$f$;
revoke all on function private.branches_of(uuid) from public, anon, authenticated;
grant execute on function private.branches_of(uuid), private.hidden_money(uuid) to authenticated;

do $mig$
declare f text; src text; out text;
begin
  foreach f in array array['public.get_ledger(uuid)', 'public.get_ledger_changes(uuid,text,boolean)'] loop
    src := pg_get_functiondef(f::regprocedure);
    out := regexp_replace(src, 'from public\.business_settings b, jsonb_array_elements\(coalesce\(b\.settings->''branches'', ''\[\]''::jsonb\)\) x\s+where b\.shop_id = p_shop and ',
      'from jsonb_array_elements(private.branches_of(p_shop)) x where ');
    if out = src or out ~ 'public\.business_settings' then raise exception '% changed; review the settings migration', f; end if;
    execute out;
  end loop;
  src := pg_get_functiondef('public.list_my_shops()'::regprocedure);
  out := regexp_replace(src, 'from public\.business_settings cfg, jsonb_array_elements\(cfg\.settings->''branches''\) b\s+where cfg\.shop_id=s\.id and ',
    'from jsonb_array_elements(private.branches_of(s.id)) b where ');
  if out = src or out ~ 'public\.business_settings' then raise exception 'list_my_shops changed; review the settings migration'; end if;
  execute out;
end $mig$;

create or replace function private.visible_settings(p_shop uuid, s jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $f$
declare near text[]; b text; own jsonb;
begin
  if not coalesce((private.hidden_money(p_shop)->>'costs')::boolean, false) then return s; end if;
  if jsonb_typeof(s#>'{pricing,templates}') = 'array' then
    s := jsonb_set(s, '{pricing,templates}', (select coalesce(jsonb_agg(t order by n), '[]') from jsonb_array_elements(s#>'{pricing,templates}') with ordinality x(t, n) where t->'archived' is distinct from 'true'));
  end if;
  if jsonb_typeof(s->'branchSettings') <> 'object' then return s; end if;
  -- Their branches, and the branches those take their settings from.
  select coalesce(array_agg(distinct c), '{}') into near from jsonb_array_elements(coalesce(s->'branches', '[]')) x,
    unnest(private.branch_chain(s->'branches', x->>'id')) c where private.works_in(p_shop, x->>'id');
  for b, own in select key, value#>'{pricing,pricing}' from jsonb_each(s->'branchSettings') where value#>'{pricing,pricing}' ? 'templates' loop
    if b = any(near) then
      s := jsonb_set(s, array['branchSettings', b, 'pricing', 'pricing', 'templates'], (select coalesce(jsonb_agg(t order by n), '[]')
        from jsonb_array_elements(own->'templates') with ordinality x(t, n) where t->'archived' is distinct from 'true'));
    else
      s := s #- array['branchSettings', b, 'pricing', 'pricing', 'templates'];
    end if;
  end loop;
  return s;
end $f$;

-- The settings as this person may see them; null when there are none saved. With the version the device
-- has, only that version comes back while it is still the latest.
create or replace function public.get_business_settings(p_shop uuid, p_version integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $f$
declare r public.business_settings;
begin
  if not public.is_shop_member(p_shop) then raise exception 'Business access denied' using errcode = '42501'; end if;
  select * into r from public.business_settings where shop_id = p_shop;
  if r.shop_id is null then return null; end if;
  if r.version = p_version then return jsonb_build_object('version', r.version); end if;
  return jsonb_build_object('settings', private.visible_settings(p_shop, r.settings), 'version', r.version, 'modified_at', r.modified_at, 'modified_by', r.modified_by);
end $f$;
revoke all on function public.get_business_settings(uuid, integer), private.visible_settings(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.get_business_settings(uuid, integer) to authenticated;

drop policy if exists business_settings_read on public.business_settings;
create policy business_settings_read on public.business_settings for select to authenticated
  using (shop_id in (select private.my_shops()) and coalesce((private.hidden_money(shop_id)->>'costs')::boolean, false) = false);

-- Saving settings from such a device: the templates it was not given all of stay as they are stored.
create or replace function private.keep_hidden_templates(p_shop uuid, was jsonb, s jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $f$
declare b text; t jsonb;
begin
  if not coalesce((private.hidden_money(p_shop)->>'costs')::boolean, false) then return s; end if;
  if was->'pricing' ? 'templates' and jsonb_typeof(s->'pricing') = 'object' then
    s := jsonb_set(s, '{pricing,templates}', was#>'{pricing,templates}');
  end if;
  for b, t in select key, value#>'{pricing,pricing,templates}' from jsonb_each(case when jsonb_typeof(was->'branchSettings') = 'object' then was->'branchSettings' else '{}' end)
             where value#>'{pricing,pricing,templates}' is not null loop
    if not private.works_in(p_shop, b) then
      -- Another branch's settings are not theirs to change at all.
      s := jsonb_set(s, array['branchSettings', b], was#>array['branchSettings', b]);
    elsif jsonb_typeof(s#>array['branchSettings', b, 'pricing', 'pricing']) = 'object' then
      s := jsonb_set(s, array['branchSettings', b, 'pricing', 'pricing', 'templates'], t);
    end if;
  end loop;
  return s;
end $f$;
revoke all on function private.keep_hidden_templates(uuid, jsonb, jsonb) from public, anon, authenticated;
do $mig$
declare src text; out text;
begin
  src := pg_get_functiondef('public.save_business_settings(uuid,integer,jsonb)'::regprocedure);
  out := replace(replace(src, $a$    if lvl < 4 and saved ? 'branchSettings' then$a$, $b$    saved:=private.keep_hidden_templates(p_shop,(select settings from public.business_settings where shop_id=p_shop),saved);
    if lvl < 4 and saved ? 'branchSettings' then$b$),
    $a$ return to_jsonb(result);$a$, $b$ return to_jsonb(result)||jsonb_build_object('settings',private.visible_settings(p_shop,result.settings));$b$);
  if out !~ 'keep_hidden_templates' or out !~ 'visible_settings' then raise exception 'save_business_settings changed; review the settings migration'; end if;
  execute out;
end $mig$;

-- Switching it on or off: devices read the settings again too.
create or replace function private.settings_on_hidden_costs() returns trigger
language plpgsql security definer set search_path = '' as $f$
begin
  update public.business_settings set settings = settings where shop_id = coalesce(new.shop_id, old.shop_id);
  return null;
end $f$;
revoke all on function private.settings_on_hidden_costs() from public, anon, authenticated;
drop trigger if exists settings_on_hidden_costs on private.hidden_costs;
create trigger settings_on_hidden_costs after insert or delete on private.hidden_costs
  for each row execute function private.settings_on_hidden_costs();
