-- Costs and profit figures stay off the devices of people who may not see them (Phase 3, 27 Dec 2026).
-- OFF for every business until its id is put in private.hidden_costs; turning it on or off refreshes
-- all its devices. Before turning it on, every device in use must run the app version that sends
-- x-psl-costs (an older one is asked to update, not given costs).
--
-- Without "see costs": no item cost, material cost price, or cost in a stock count. What pricing a
-- template offline needs comes separately (templateCosts): the costs of items its formulas name, and
-- nothing else. Without "see profit": no cost stamped on a job or kept in a priced template line.
-- Without either: no stock values, and no unit cost on stock movements.
create table if not exists private.hidden_costs (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  since timestamptz not null default now()
);
alter table private.hidden_costs enable row level security;
revoke all on private.hidden_costs from public, anon, authenticated;

create or replace function private.reset_on_hidden_costs() returns trigger
language plpgsql security definer set search_path = '' as $f$
begin
  insert into private.ledger_resets as r (shop_id, changed)
    select s.id, pg_current_xact_id() from public.shops s where s.id = coalesce(new.shop_id, old.shop_id)
    on conflict (shop_id) do update set changed = excluded.changed where r.changed < excluded.changed;
  return null;
end $f$;
drop trigger if exists reset_on_hidden_costs on private.hidden_costs;
create trigger reset_on_hidden_costs after insert or delete on private.hidden_costs
  for each row execute function private.reset_on_hidden_costs();

-- What this person is not shown, or null when nothing is hidden.
create or replace function private.hidden_money(p_shop uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $f$
declare r jsonb;
begin
  if not exists (select 1 from private.hidden_costs where shop_id = p_shop) then return null; end if;
  r := private.money_rights(p_shop);
  if (r->>'seeCosts')::boolean and (r->>'seeProfit')::boolean then return null; end if;
  return jsonb_build_object('costs', not (r->>'seeCosts')::boolean, 'profit', not (r->>'seeProfit')::boolean);
end $f$;

-- A job, order line or quotation line without what it cost.
create or replace function private.without_cost(j jsonb) returns jsonb
language sql immutable set search_path = '' as $f$
  select case when jsonb_typeof(j->'templateSnapshot') = 'object' then
      jsonb_set(j - 'costRates', '{templateSnapshot}', (j->'templateSnapshot')
        || jsonb_build_object('expenses', '[]'::jsonb,
             'price', coalesce(nullif(j#>'{templateSnapshot,price}', 'null'), '{}') - 'cost' - 'raw',
             'references', (select coalesce(jsonb_agg(case when r->>'kind' = 'price' then r else r - 'amount' - 'per' - 'rate' - 'materialRate' end order by n), '[]')
                from jsonb_array_elements(case when jsonb_typeof(j#>'{templateSnapshot,references}') = 'array' then j#>'{templateSnapshot,references}' else '[]' end) with ordinality x(r, n))))
    else j - 'costRates' end
$f$;
-- The same for every job inside a record (a sale correction keeps the job before and after).
create or replace function private.without_costs_inside(j jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $f$
begin
  if j::text !~ '"(costRates|templateSnapshot)"' then return j; end if;
  if jsonb_typeof(j) = 'object' then
    if j ? 'costRates' or j ? 'templateSnapshot' then j := private.without_cost(j); end if;
    return (select coalesce(jsonb_object_agg(k, case when k = 'templateSnapshot' then v else private.without_costs_inside(v) end), '{}') from jsonb_each(j) e(k, v));
  elsif jsonb_typeof(j) = 'array' then
    return (select coalesce(jsonb_agg(private.without_costs_inside(v) order by n), '[]') from jsonb_array_elements(j) with ordinality x(v, n));
  end if;
  return j;
end $f$;

-- An expense without what each material on it cost (its total stays: accounts and drawers need it).
create or replace function private.without_purchase_prices(j jsonb) returns jsonb
language sql immutable set search_path = '' as $f$
  select case when jsonb_typeof(j->'materials') = 'array' then jsonb_set(j, '{materials}',
      (select coalesce(jsonb_agg(m - 'amount' order by n), '[]') from jsonb_array_elements(j->'materials') with ordinality x(m, n))) else j end
$f$;

-- The pricing templates this person's branch uses (every branch's, for someone who works at all).
create or replace function private.templates_in_use(p_shop uuid) returns setof jsonb
language plpgsql stable security definer set search_path = '' as $f$
declare v record; s jsonb; b text;
begin
  select * into v from private.branch_view(p_shop);
  for b in select coalesce(private.request_branch(p_shop), 'main') union
      select x->>'id' from public.business_settings t, jsonb_array_elements(coalesce(t.settings->'branches', '[]')) x
       where t.shop_id = p_shop and v.has_branches and v.keep_branch is null and not coalesce((x->>'archived')::boolean, false) loop
    s := private.branch_settings(p_shop, b)->'pricing';
    if coalesce((s->>'enabled')::boolean, false) then
      return query select t from jsonb_array_elements(coalesce(s->'templates', '[]')) t where t->'archived' = 'false';
    end if;
  end loop;
  -- A one-time template on a quotation that can still become an order.
  return query select l#>'{templateSnapshot,template}' from public.quotations q, jsonb_array_elements(coalesce(q.data->'lines', '[]')) l
    where q.shop_id = p_shop and (not v.has_branches or v.keep_branch is null or coalesce(q.branch_id, 'main') = v.keep_branch)
      and coalesce(q.data->>'status', '') not in ('converted', 'archived', 'deleted') and l#>'{templateSnapshot,template,custom}' = 'true';
end $f$;

-- The costs those templates need, exactly as stored: [{id, costing}] for items, [{id, costPrice, ownCostOnly}]
-- for materials. An item or material needed but without a cost is listed too, so "no cost" is known.
create or replace function private.template_costs(p_shop uuid) returns jsonb
language sql stable security definer set search_path = '' as $f$
  with tpl as materialized (select t from private.templates_in_use(p_shop) t),
  names as (select distinct n from tpl, jsonb_array_elements(coalesce(t->'computed', '[]') || coalesce(t->'expenses', '[]')) f,
              unnest(private.tpl_names(f->'expression')) n),
  options as (select distinct o->>'serviceId' id from tpl, jsonb_array_elements(coalesce(t->'variables', '[]')) v,
              jsonb_array_elements(coalesce(v->'options', '[]')) o where v->>'kind' = 'material' and o->>'serviceId' is not null),
  needed as (select s.* from public.services s where s.shop_id = p_shop and not s.archived
              and (s.costing->>'key' in (select n from names) or s.id::text in (select id from options))),
  mats as (select m.* from public.materials m where m.shop_id = p_shop and m.id in (select material_id from needed)),
  -- An older material without its own cost borrows it from the oldest item with a whole cost.
  lent as (select x.* from mats m cross join lateral (select s.* from public.services s where s.shop_id = p_shop and s.material_id = m.id
              and not s.archived and s.costing ? 'amount' and not s.costing ? 'basis' order by s.created_at, s.id limit 1) x
            where m.cost_price is null and not coalesce(m.own_cost_only, false))
  select coalesce((select jsonb_agg(jsonb_build_object('id', id, 'costing', costing) order by id) from (select id, costing from needed union select id, costing from lent) a), '[]')
      || coalesce((select jsonb_agg(jsonb_build_object('id', id, 'costPrice', cost_price, 'ownCostOnly', coalesce(own_cost_only, false)) order by id) from mats), '[]')
$f$;

-- Whether this person's rank opens a page (Business Settings → Page access). Not set: treated as yes.
create or replace function private.opens_page(p_shop uuid, p_page text) returns boolean
language sql stable security definer set search_path = '' as $f$
  select coalesce((select m.rank >= 4 or coalesce(b.settings->'pageAccess'->m.rank::text, jsonb_build_array(p_page)) ? p_page
    from private.working_members m join public.business_settings b on b.shop_id = m.shop_id where m.shop_id = p_shop and m.user_id = auth.uid()), false)
$f$;

-- A download, or part of one, as this person may see it.
create or replace function private.visible_ledger(p_shop uuid, l jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $f$
declare h jsonb := private.hidden_money(p_shop); costs boolean; profit boolean; k text;
begin
  if h is null or jsonb_typeof(l) is distinct from 'object' then return l; end if;
  if nullif(current_setting('request.headers', true), '')::json->>'x-psl-costs' is null then
    raise exception 'Update PrintShopLedger on this device to go on syncing. Your unsent work is kept.' using errcode = 'P0001';
  end if;
  costs := (h->>'costs')::boolean; profit := (h->>'profit')::boolean;
  if costs then
    if jsonb_typeof(l->'services') = 'array' then
      l := jsonb_set(l, '{services}', (select coalesce(jsonb_agg(v || jsonb_build_object('costing',
            case when v->'costing' ? 'key' then jsonb_build_object('key', v#>'{costing,key}') else 'null' end) order by n), '[]')
        from jsonb_array_elements(l->'services') with ordinality x(v, n)))
        || jsonb_build_object('moneyHidden', h, 'templateCosts', private.template_costs(p_shop));
    end if;
    if jsonb_typeof(l->'materials') = 'array' then
      l := jsonb_set(l, '{materials}', (select coalesce(jsonb_agg(v - 'costPrice' order by n), '[]') from jsonb_array_elements(l->'materials') with ordinality x(v, n)));
    end if;
    if jsonb_typeof(l->'stockCounts') = 'array' then
      l := jsonb_set(l, '{stockCounts}', (select coalesce(jsonb_agg(case when jsonb_typeof(v->'lines') = 'array' then jsonb_set(v, '{lines}',
            (select coalesce(jsonb_agg(line - 'unitCost' - 'value' order by i), '[]') from jsonb_array_elements(v->'lines') with ordinality y(line, i))) else v end order by n), '[]')
        from jsonb_array_elements(l->'stockCounts') with ordinality x(v, n)));
    end if;
    -- Someone who can't open Expenses doesn't need what materials were bought for either. (Someone who
    -- can edits those expenses, and must not send them back without their prices.)
    if not private.opens_page(p_shop, 'Expenses') then
      if jsonb_typeof(l->'expenses') = 'array' then
        l := jsonb_set(l, '{expenses}', (select coalesce(jsonb_agg(private.without_purchase_prices(v) order by n), '[]') from jsonb_array_elements(l->'expenses') with ordinality x(v, n)));
      end if;
      if jsonb_typeof(l->'expenseHistory') = 'array' then
        l := jsonb_set(l, '{expenseHistory}', (select coalesce(jsonb_agg(v
            || case when jsonb_typeof(v->'before') = 'object' then jsonb_build_object('before', private.without_purchase_prices(v->'before')) else '{}' end
            || case when jsonb_typeof(v->'after') = 'object' then jsonb_build_object('after', private.without_purchase_prices(v->'after')) else '{}' end order by n), '[]')
          from jsonb_array_elements(l->'expenseHistory') with ordinality x(v, n)));
      end if;
    end if;
    -- What a restock was bought for.
    if jsonb_typeof(l->'materialHistory') = 'array' then
      l := jsonb_set(l, '{materialHistory}', (select coalesce(jsonb_agg(case when v->'after' ? 'cost' then v #- '{after,cost}' else v end order by n), '[]')
        from jsonb_array_elements(l->'materialHistory') with ordinality x(v, n)));
    end if;
  elsif jsonb_typeof(l->'services') = 'array' then
    l := l || jsonb_build_object('moneyHidden', h, 'templateCosts', '[]'::jsonb);
  end if;
  if profit then
    foreach k in array array['jobs', 'checkouts', 'quotations'] loop
      if jsonb_typeof(l->k) = 'array' then
        l := jsonb_set(l, array[k], (select coalesce(jsonb_agg(case
              when k = 'jobs' and (v ? 'costRates' or v ? 'templateSnapshot') then private.without_cost(v)
              when k = 'checkouts' and jsonb_typeof(v->'jobs') = 'array' then jsonb_set(v, '{jobs}', (select coalesce(jsonb_agg(private.without_cost(j) order by i), '[]') from jsonb_array_elements(v->'jobs') with ordinality y(j, i)))
              when k = 'quotations' and jsonb_typeof(v->'lines') = 'array' then jsonb_set(v, '{lines}', (select coalesce(jsonb_agg(private.without_cost(j) order by i), '[]') from jsonb_array_elements(v->'lines') with ordinality y(j, i)))
              else v end order by n), '[]')
          from jsonb_array_elements(l->k) with ordinality x(v, n)));
      end if;
    end loop;
    if jsonb_typeof(l->'saleAdjustments') = 'array' then
      l := jsonb_set(l, '{saleAdjustments}', private.without_costs_inside(l->'saleAdjustments'));
    end if;
  end if;
  if costs and profit then
    if jsonb_typeof(l->'materialHistory') = 'array' then
      l := jsonb_set(l, '{materialHistory}', (select coalesce(jsonb_agg(v - 'unitCost' - 'costActual' order by n), '[]') from jsonb_array_elements(l->'materialHistory') with ordinality x(v, n)));
    end if;
    foreach k in array array['stockValues', 'lateCosts'] loop
      if jsonb_typeof(l->k) = 'array' then l := jsonb_set(l, array[k], '[]'); end if;
    end loop;
  end if;
  return l;
end $f$;
revoke all on function private.reset_on_hidden_costs(), private.hidden_money(uuid), private.without_cost(jsonb), private.without_costs_inside(jsonb), private.without_purchase_prices(jsonb), private.opens_page(uuid, text),
  private.templates_in_use(uuid), private.template_costs(uuid), private.visible_ledger(uuid, jsonb) from public, anon, authenticated;
grant execute on function private.visible_ledger(uuid, jsonb) to authenticated;

-- The two downloads, for a person asking directly. Inside a server function (current_user is then its
-- owner) they give the whole copy it needs to work with; what such a function returns is filtered below.
do $mig$
declare src text; out text; f record;
begin
  -- Older installations can have CRLF in the stored function body.
  src := replace(pg_get_functiondef('public.get_ledger(uuid)'::regprocedure), chr(13) || chr(10), chr(10));
  out := replace(src, $a$  perform set_config('psl.ledger', prev, true);
  return result;
end$a$, $b$  perform set_config('psl.ledger', prev, true);
  if v.has_branches and v.keep_branch is not null and result ? 'operationHistory' then
    -- Another branch's money accounts stay out of the change history here too, as in get_ledger_changes.
    result := jsonb_set(result, '{operationHistory}', private.branch_operation_history(p_shop, result->'operationHistory', result->'moneyAccounts'));
  end if;
  if current_user in ('authenticated', 'anon') then return private.visible_ledger(p_shop, result); end if;
  return result;
end$b$);
  if out = src then raise exception 'get_ledger changed; review the filtered download migration'; end if;
  execute out;

  src := pg_get_functiondef('public.get_ledger_changes(uuid,text,boolean)'::regprocedure);
  out := regexp_replace(src, '''ledger'',(jsonb_build_object\(part,v_[a-zA-Z]+\))\)', '''ledger'',case when current_user in (''authenticated'',''anon'') then private.visible_ledger(p_shop,\1) else \1 end)', 'g');
  if (select count(*) from regexp_matches(out, 'private\.visible_ledger', 'g')) <> 8 then raise exception 'get_ledger_changes sections changed; review the filtered download migration'; end if;
  src := out;
  out := replace(src, $a$  if part = 'core' then
    return jsonb_build_object('cursor',cur::text,'part',part,$a$, $b$  if current_user in ('authenticated', 'anon') then result := private.visible_ledger(p_shop, result); end if;

  if part = 'core' then
    return jsonb_build_object('cursor',cur::text,'part',part,$b$);
  if out = src then raise exception 'get_ledger_changes changed; review the filtered download migration'; end if;
  execute out;

  -- The older downloads: only server functions still use them.
  for f in select p.oid::regprocedure fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'get\_ledger\_before\_%' or p.proname like 'get\_ledger\_changes\_before\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.fn);
  end loop;
end $mig$;

-- Server functions that hand the business back after a change.
create or replace function public.apply_supervised_event(p_shop uuid, p_event jsonb) returns jsonb
language sql set search_path = '' as $f$
  select private.assert_event_pages(p_shop, p_event);
  select private.visible_ledger(p_shop, private.apply_supervised_event(p_shop, p_event));
$f$;
create or replace function public.get_sync_conflict(p_shop uuid, p_event uuid) returns jsonb
language sql set search_path = '' as $f$
  select case when jsonb_typeof(c->'ledger') = 'object' then jsonb_set(c, '{ledger}', private.visible_ledger(p_shop, c->'ledger')) else c end
    from private.get_sync_conflict(p_shop, p_event) c
$f$;
do $mig$
declare src text; out text;
begin
  src := pg_get_functiondef('public.approve_correction_request(uuid,uuid,jsonb)'::regprocedure);
  out := replace(replace(src, 'then return public.get_ledger(p_shop);end if;', 'then return private.visible_ledger(p_shop,public.get_ledger(p_shop));end if;'),
    ' return result;', ' return private.visible_ledger(p_shop,result);');
  if (select count(*) from regexp_matches(out, 'visible_ledger', 'g')) <> 2 then raise exception 'approve_correction_request changed; review the filtered download migration'; end if;
  execute out;
end $mig$;
