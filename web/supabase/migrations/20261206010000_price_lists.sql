-- Price lists (plans/wholesale-prices.md): named price lists such as Wholesale, beside the usual
-- (retail) prices. Business Settings → Features → Price lists turns them on (off until then);
-- settings.priceLists holds the lists, who may switch a sale's list (switchRank, Admins and above)
-- and what a quantity below a list's minimum does (belowMinimum: 'retail' or 'block').
-- * An item keeps a price per list (services.list_prices: {list: {price, tiers?, packs?, min?}}),
--   set with its icon, category and code (service.display_set, data.listPrices). No price = retail.
-- * A customer can have a list (customers.price_list, '' = retail), set with "Called as"
--   (customer.called_as_set, data.priceList) by the rank allowed to switch lists.
-- * A sale line, quotation line or template snapshot carries priceList. The customer's own list may
--   always be used; another list needs the rank set. The server prices the line from the list.
-- * A pricing template can have a profit rate per list (pricing.listRates: {list: {rate, floor}}).
-- * A branch with its own prices uses retail for the items it prices itself.
-- Also: a stage move entered from a printed job list keeps the list's number (metadata.lastSheet).
alter table public.services add column if not exists list_prices jsonb not null default '{}'::jsonb;
alter table public.services drop constraint if exists services_list_prices_check;
alter table public.services add constraint services_list_prices_check check (jsonb_typeof(list_prices) = 'object');
alter table public.customers add column if not exists price_list text not null default '';
alter table public.customers drop constraint if exists customers_price_list_check;
alter table public.customers add constraint customers_price_list_check check (length(price_list) <= 30);

-- 1. Checks.
create or replace function private.valid_list_prices(p jsonb) returns boolean
language sql immutable set search_path to '' as $f$
 select coalesce(
  jsonb_typeof(p) = 'object' and (select count(*) from jsonb_object_keys(p)) <= 10
  and not exists(select 1 from jsonb_each(p) e where
   e.key !~ '^[a-z0-9][a-z0-9-]{0,29}$' or jsonb_typeof(e.value) is distinct from 'object'
   or exists(select 1 from jsonb_object_keys(e.value) k where k not in ('price', 'tiers', 'packs', 'min'))
   or jsonb_typeof(e.value->'price') is distinct from 'number'
   or (e.value->>'price')::numeric <> trunc((e.value->>'price')::numeric) or (e.value->>'price')::numeric not between 0 and 100000000000
   or (e.value ? 'tiers' and not private.valid_price_tiers(e.value->'tiers'))
   or (e.value ? 'packs' and not private.valid_pack_prices(e.value->'packs'))
   or (e.value ? 'min' and (jsonb_typeof(e.value->'min') is distinct from 'number'
       or (e.value->>'min')::numeric <> trunc((e.value->>'min')::numeric) or (e.value->>'min')::numeric not between 0 and 1000000))),
  false) $f$;

-- The business's price list settings, when lists are on and the list exists.
create or replace function private.price_list_settings(p_shop uuid, p_list text) returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
declare st jsonb;
begin
  select settings into st from public.business_settings where shop_id = p_shop;
  if st->'features'->'Price lists' is distinct from 'true'::jsonb then
    raise exception 'Price lists are turned off. Review the sale.' using errcode = 'PT409';
  end if;
  if not exists(select 1 from jsonb_array_elements(coalesce(st->'priceLists'->'lists', '[]'::jsonb)) x
                where x->>'id' = p_list and x->'archived' is distinct from 'true'::jsonb) then
    raise exception 'That price list is no longer available. Review the sale.' using errcode = 'PT409';
  end if;
  return coalesce(st->'priceLists', '{}'::jsonb);
end $f$;

-- A line's list: the customer's own, or another one by the rank allowed to switch.
create or replace function private.check_price_list(p_shop uuid, line jsonb, p_customer uuid) returns void
language plpgsql stable security definer set search_path to '' as $f$
declare lst text; own text; st jsonb;
begin
  if line ? 'priceList' and (jsonb_typeof(line->'priceList') is distinct from 'string' or length(line->>'priceList') > 30) then
    raise exception 'Invalid price list';
  end if;
  lst := coalesce(line->>'priceList', '');
  if line ? 'templateSnapshot' and coalesce(line->'templateSnapshot'->>'priceList', '') <> lst then raise exception 'Invalid price list'; end if;
  if lst = '' then return; end if;
  st := private.price_list_settings(p_shop, lst);
  select c.price_list into own from public.customers c where c.shop_id = p_shop and c.id = p_customer;
  if own is distinct from lst and coalesce((select m.access_level from public.shop_members m where m.shop_id = p_shop and m.user_id = auth.uid() and not m.archived), 0)
     < coalesce((st->>'switchRank')::int, 2) then
    raise exception 'Your role cannot change the price list for this customer. Ask an Admin.' using errcode = 'PT409';
  end if;
end $f$;

-- An item as priced on a list: the list's price, ranges and packs from its minimum; retail below it
-- (or refused when the business says so).
create or replace function private.list_service(p_shop uuid, s public.services, p_list text, q numeric) returns public.services
language plpgsql stable security definer set search_path to '' as $f$
declare st jsonb; ent jsonb; mn numeric; nm text;
begin
  -- A partner's item keeps its fixed price (partners come before lists).
  if s.id is null or coalesce(p_list, '') = '' or s.custom_price or coalesce(s.production, '{}'::jsonb) ? 'partnerOf' then return s; end if;
  st := private.price_list_settings(p_shop, p_list);
  ent := s.list_prices->p_list;
  if jsonb_typeof(ent) is distinct from 'object' or jsonb_typeof(ent->'price') is distinct from 'number' then return s; end if;
  mn := coalesce((ent->>'min')::numeric, 0);
  if q is not null and q < mn then
    if st->>'belowMinimum' = 'block' then
      select x->>'name' into nm from jsonb_array_elements(st->'lists') x where x->>'id' = p_list;
      raise exception 'The % price for % starts at %.', coalesce(nm, p_list), s.description, mn using errcode = 'PT409';
    end if;
    return s;
  end if;
  s.price := (ent->>'price')::bigint;
  s.price_tiers := coalesce(ent->'tiers', '[]'::jsonb);
  s.pack_prices := coalesce(ent->'packs', '[]'::jsonb);
  return s;
end $f$;

-- A template as priced on a list: the list's profit rate and minimum rate, when it has one.
create or replace function private.list_template(p_shop uuid, t jsonb, p_list text) returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
declare r jsonb;
begin
  if coalesce(p_list, '') = '' then return t; end if;
  perform private.price_list_settings(p_shop, p_list);
  r := t->'pricing'->'listRates'->p_list;
  if r is null then return t; end if;
  if jsonb_typeof(r->'rate') is distinct from 'number' or jsonb_typeof(r->'floor') is distinct from 'number'
     or (r->>'floor')::numeric < 0 or (r->>'floor')::numeric > (r->>'rate')::numeric or (r->>'rate')::numeric > 1000
     or (t->'pricing'->>'method' = 'margin' and (r->>'rate')::numeric >= 100) then
    raise exception 'Invalid template list rate';
  end if;
  return jsonb_set(jsonb_set(t, '{pricing,rate}', r->'rate'), '{pricing,floor}', r->'floor');
end $f$;
revoke all on function private.valid_list_prices(jsonb), private.price_list_settings(uuid,text), private.check_price_list(uuid,jsonb,uuid),
  private.list_service(uuid,public.services,text,numeric), private.list_template(uuid,jsonb,text) from public, anon;

do $patch$
declare d text; n text;
begin
  -- 2. Settings: the lists are saved on the Jobs & payments tab.
  d := pg_get_functiondef('private.settings_tab_keys(jsonb)'::regprocedure);
  if position('priceLists' in d) = 0 then
    n := replace(d, $x$('Team work','teamWork')$x$, $x$('Jobs & payments','priceLists'),('Team work','teamWork')$x$);
    if n = d then raise exception 'price_lists: settings_tab_keys not found'; end if;
    execute n;
  end if;

  -- 3. The business copy carries an item's list prices and a customer's list.
  d := pg_get_functiondef('public.get_ledger(uuid)'::regprocedure);
  if position('listPrices' in d) = 0 then
    n := replace(d, $x$'minQuantity',coalesce(min_quantity,0))$x$, $x$'minQuantity',coalesce(min_quantity,0),'listPrices',coalesce(list_prices,'{}'::jsonb))$x$);
    if n = d then raise exception 'price_lists: get_ledger services not found'; end if;
    d := n;
    n := replace(d, $x$'creditLimit', c.credit_limit,$x$, $x$'creditLimit', c.credit_limit, 'priceList', coalesce(c.price_list, ''),$x$);
    if n = d then raise exception 'price_lists: get_ledger customers not found'; end if;
    execute n;
  end if;
  -- A branch's own price leaves the item without list prices there (the business's kept under base).
  d := pg_get_functiondef('private.branch_price_services(uuid,jsonb)'::regprocedure);
  if position('listPrices' in d) = 0 then
    n := replace(d, $x$'priceTiers', '[]'::jsonb, 'branchPriced', true,$x$, $x$'priceTiers', '[]'::jsonb, 'listPrices', '{}'::jsonb, 'branchPriced', true,$x$);
    if n = d then raise exception 'price_lists: branch_price_services not found'; end if;
    d := n;
    n := replace(d, $x$coalesce(e.v->'priceTiers', '[]'::jsonb))$x$, $x$coalesce(e.v->'priceTiers', '[]'::jsonb), 'listPrices', coalesce(e.v->'listPrices', '{}'::jsonb))$x$);
    if n = d then raise exception 'price_lists: branch_price_services base not found'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('private.branch_service(uuid,public.services)'::regprocedure);
  if position('list_prices' in d) = 0 then
    n := replace(d, $x$s.price_tiers := '[]'::jsonb;$x$, $x$s.price_tiers := '[]'::jsonb;
  s.list_prices := '{}'::jsonb;$x$);
    if n = d then raise exception 'price_lists: branch_service not found'; end if;
    execute n;
  end if;

  -- 4. Set with the item's icon, category, code and tags.
  d := pg_get_functiondef('public.apply_service_display_event(uuid,jsonb)'::regprocedure);
  if position('list_prices' in d) = 0 then
    n := replace(d, $x$  select name into label from public.shop_members where shop_id = p_shop and user_id = auth.uid();$x$,
      $x$  if d ? 'listPrices' and not private.valid_list_prices(d->'listPrices') then raise exception 'Check the price list prices'; end if;
  select name into label from public.shop_members where shop_id = p_shop and user_id = auth.uid();$x$);
    if n = d then raise exception 'price_lists: display event label not found'; end if;
    d := n;
    n := replace(d, $x$code = v_code, tags = v_tags,$x$, $x$code = v_code, tags = v_tags, list_prices = case when d ? 'listPrices' then d->'listPrices' else list_prices end,$x$);
    if n = d then raise exception 'price_lists: display event update not found'; end if;
    execute n;
  end if;

  -- 5. A customer's list, set with "Called as" by the rank allowed to switch lists.
  d := pg_get_functiondef('public.apply_customer_called_as_event(uuid,jsonb)'::regprocedure);
  if position('price_list' in d) = 0 then
    n := replace(d, $x$  select name into label from public.shop_members where shop_id = p_shop and user_id = auth.uid();$x$,
      $x$  if d ? 'priceList' then
    if jsonb_typeof(d->'priceList') is distinct from 'string' or length(d->>'priceList') > 30 then raise exception 'Invalid price list'; end if;
    if d->>'priceList' is distinct from c.price_list then
      if d->>'priceList' <> '' then perform private.price_list_settings(p_shop, d->>'priceList'); end if;
      if coalesce((select m.access_level from public.shop_members m where m.shop_id = p_shop and m.user_id = auth.uid() and not m.archived), 0)
         < coalesce(((select s.settings from public.business_settings s where s.shop_id = p_shop)->'priceLists'->>'switchRank')::int, 2) then
        raise exception 'Your role cannot change a customer''s price list. Ask an Admin.' using errcode = 'PT409';
      end if;
    end if;
  end if;
  select name into label from public.shop_members where shop_id = p_shop and user_id = auth.uid();$x$);
    if n = d then raise exception 'price_lists: called as label not found'; end if;
    d := n;
    n := replace(d, $x$update public.customers set called_as = v_called,$x$,
      $x$update public.customers set called_as = v_called, price_list = case when d ? 'priceList' then d->>'priceList' else price_list end,$x$);
    if n = d then raise exception 'price_lists: called as update not found'; end if;
    execute n;
  end if;

  -- 6. Sales: each line's list is checked, and an item is priced from it.
  d := pg_get_functiondef('public.apply_checkout_event(uuid,jsonb)'::regprocedure);
  if position('check_price_list' in d) = 0 then
    n := regexp_replace(d, '(seen:=array_append\(seen,item_id\);)(\s*)(if line \? ''templateSnapshot'' then)',
      '\1\2perform private.check_price_list(p_shop,line,c);\2\3');
    if n = d then raise exception 'price_lists: checkout line loop not found'; end if;
    d := n;
    n := replace(d, $x$svc:=private.branch_service(p_shop,svc);perform private.assert_sold_here(p_shop,svc);$x$,
      $x$svc:=private.list_service(p_shop,private.branch_service(p_shop,svc),line->>'priceList',(line->>'quantity')::numeric);perform private.assert_sold_here(p_shop,svc);$x$);
    if n = d then raise exception 'price_lists: checkout item price not found'; end if;
    execute n;
  end if;

  -- 7. Quotations: the same check on each line (their prices are the business's to set).
  d := pg_get_functiondef('public.apply_quotation_event(uuid,jsonb)'::regprocedure);
  if position('check_price_list' in d) = 0 then
    n := regexp_replace(d, '(\n)(\s*)(if line \? ''templateSnapshot'' then\s+perform private\.price_template_snapshot\()',
      '\1\2perform private.check_price_list(p_shop,line,(d->>''customerId'')::uuid);\1\2\3');
    if n = d then raise exception 'price_lists: quotation line not found'; end if;
    execute n;
  end if;

  -- 8. Templates: a snapshot on a list is priced with the list's rate.
  d := pg_get_functiondef('private.price_template_snapshot(uuid,jsonb,numeric,boolean)'::regprocedure);
  if position('list_template' in d) = 0 then
    n := replace(d, $x$ if not found or pricing->'enabled' is distinct from 'true'::jsonb or t is distinct from snapshot->'template' then$x$,
      $x$ if found and snapshot ? 'priceList' then t := private.list_template(p_shop, t, snapshot->>'priceList'); end if;
 if not found or pricing->'enabled' is distinct from 'true'::jsonb or t is distinct from snapshot->'template' then$x$);
    if n = d then raise exception 'price_lists: template lookup not found'; end if;
    d := n;
    n := replace(d, $x$ if fresh is distinct from snapshot then$x$,
      $x$ if snapshot ? 'priceList' then fresh := fresh || jsonb_build_object('priceList', snapshot->'priceList'); end if;
 if fresh is distinct from snapshot then$x$);
    if n = d then raise exception 'price_lists: template compare not found'; end if;
    execute n;
  end if;

  -- 9. A stage moved from a printed job list keeps the list's number.
  d := pg_get_functiondef('private.apply_job_status_event_core(uuid,jsonb)'::regprocedure);
  if position('lastSheet' in d) = 0 then
    n := replace(d, $x$'stageHeldMs',0),production_status=$x$,
      $x$'stageHeldMs',0)||case when d ? 'sheet' then jsonb_build_object('lastSheet',btrim(d->>'sheet')) else '{}'::jsonb end,production_status=$x$);
    if n = d then raise exception 'price_lists: job status sheet not found'; end if;
    execute n;
  end if;
end $patch$;

-- The layered download, kept to check the one-pass one, carries the same.
create or replace function private.get_ledger_layered(p_shop uuid) returns jsonb
language plpgsql stable set search_path to '' as $f$
declare prev text := coalesce(current_setting('psl.ledger', true), ''); result jsonb;
begin
  perform set_config('psl.ledger', 'on', true);
  result := public.get_ledger_before_min_order(p_shop);
  if result ? 'services' then
    result := jsonb_set(result, '{services}', (
      select coalesce(jsonb_agg(x.v || jsonb_build_object('minQuantity', coalesce(s.min_quantity, 0),
          'listPrices', case when x.v ? 'base' then '{}'::jsonb else coalesce(s.list_prices, '{}'::jsonb) end)
        || case when x.v ? 'base' then jsonb_build_object('base', (x.v->'base') || jsonb_build_object('listPrices', coalesce(s.list_prices, '{}'::jsonb))) else '{}'::jsonb end
        order by x.n), '[]'::jsonb)
      from jsonb_array_elements(result->'services') with ordinality x(v, n)
      left join public.services s on s.shop_id = p_shop and s.id = (x.v->>'id')::uuid));
  end if;
  if result ? 'customers' then
    result := jsonb_set(result, '{customers}', (
      select coalesce(jsonb_agg(x.v || jsonb_build_object('priceList', coalesce(c.price_list, '')) order by x.n), '[]'::jsonb)
      from jsonb_array_elements(result->'customers') with ordinality x(v, n)
      left join public.customers c on c.shop_id = p_shop and c.id = (x.v->>'id')::uuid));
  end if;
  perform set_config('psl.ledger', prev, true);
  return result;
end $f$;
revoke all on function private.get_ledger_layered(uuid) from public, anon;
