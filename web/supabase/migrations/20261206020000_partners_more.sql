-- Partners, the rest of step 5 (plans/partners.md), and price lists at branches with their own prices
-- (plans/wholesale-prices.md).
-- * A partner's item sold to someone else: only by an Admin or higher, with a reason on the line
--   (partnerOverride); the partner's stock is used first, as for the partner.
-- * A partner's job is collected all together unless its agreement allows parts (collectRule):
--   a handover in parts is refused otherwise.
-- * A branch with its own prices can give an item its own list prices (Wholesale…), kept with the
--   branch's price for the item (branch_prices.list_prices, set_branch_list_prices).
alter table public.branch_prices add column if not exists list_prices jsonb not null default '{}'::jsonb;
alter table public.branch_prices drop constraint if exists branch_prices_list_prices_check;
alter table public.branch_prices add constraint branch_prices_list_prices_check check (jsonb_typeof(list_prices) = 'object');

-- 1. A partner's item for another customer.
create or replace function private.check_partner_sale(p_shop uuid, line jsonb, p_customer uuid) returns void
language plpgsql stable security definer set search_path to '' as $f$
declare po text; nm text;
begin
  select s.production->>'partnerOf', s.description into po, nm from public.services s
   where s.shop_id = p_shop and s.id::text = line->>'serviceId';
  if po is null or po = p_customer::text then return; end if;
  if jsonb_typeof(line->'partnerOverride') is distinct from 'string' or length(btrim(line->>'partnerOverride')) not between 1 and 200 then
    raise exception '% is made for a partner: sell it to them, or an Admin can give a reason.', nm using errcode = 'PT409';
  end if;
  if coalesce((select m.access_level from public.shop_members m where m.shop_id = p_shop and m.user_id = auth.uid() and not m.archived), 0) < 2 then
    raise exception 'Only an Admin or higher can sell a partner''s item to someone else.' using errcode = 'PT409';
  end if;
end $f$;

-- 2. Branch list prices.
create or replace function public.set_branch_list_prices(p_shop uuid, p_service uuid, p_list_prices jsonb) returns void
language plpgsql security definer set search_path to '' as $f$
declare br text := private.price_branch(p_shop); lvl integer;
begin
  if not public.is_shop_member(p_shop) then raise exception 'Business access denied'; end if;
  select access_level into lvl from public.shop_members where shop_id = p_shop and user_id = auth.uid();
  if coalesce(lvl, 0) < 2 then raise exception 'Only Admin or higher can set branch prices'; end if;
  if br is null then raise exception 'Branch prices are off, or this device is in the main branch (which uses the business prices).'; end if;
  if not private.valid_list_prices(p_list_prices) then raise exception 'Check the price list prices'; end if;
  update public.branch_prices set list_prices = p_list_prices, modified_by = auth.uid(), modified_at = now()
   where shop_id = p_shop and branch_id = br and service_id = p_service;
  if not found then raise exception 'Set the item''s price at this branch first'; end if;
  -- Devices pick up the change with their next sync.
  update public.services set version = version where shop_id = p_shop and id = p_service;
end $f$;
revoke all on function private.check_partner_sale(uuid,jsonb,uuid) from public, anon;
revoke all on function public.set_branch_list_prices(uuid,uuid,jsonb) from public, anon;
grant execute on function public.set_branch_list_prices(uuid,uuid,jsonb) to authenticated;

do $patch$
declare d text; n text;
begin
  -- The checkout checks each line's partner item.
  d := pg_get_functiondef('public.apply_checkout_event(uuid,jsonb)'::regprocedure);
  if position('check_partner_sale' in d) = 0 then
    n := replace(d, $x$perform private.check_price_list(p_shop,line,c);$x$,
      $x$perform private.check_price_list(p_shop,line,c);perform private.check_partner_sale(p_shop,line,c);$x$);
    if n = d then raise exception 'partners_more: checkout line check not found'; end if;
    execute n;
  end if;

  -- Collection in parts only when the partner's agreement allows it.
  d := pg_get_functiondef('private.apply_job_handover_event_core(uuid,jsonb)'::regprocedure);
  if position('collectRule' in d) = 0 then
    n := regexp_replace(d, '(finished\s*:=\s*j\.production_status\s*=\s*''Completed'';)',
      '\1
  -- A partner''s job is collected all together unless its agreement allows parts.
  if k = ''job.handed_over'' and meta->''partner''->>''itemId'' is not null
     and coalesce((select r.data->>''collectRule'' from public.stock_records r where r.shop_id = p_shop and r.collection = ''partnerItems''
                   and r.id::text = meta->''partner''->>''itemId''), ''together'') <> ''parts'' then
    raise exception ''This partner collects everything together. Move the job to Collected when they take it.'' using errcode = ''PT409'';
  end if;');
    if n = d then raise exception 'partners_more: handover finished line not found'; end if;
    execute n;
  end if;

  -- A branch's own price brings its own list prices.
  d := pg_get_functiondef('private.branch_price_services(uuid,jsonb)'::regprocedure);
  if position('bp.list_prices' in d) = 0 then
    n := replace(d, $x$'listPrices', '{}'::jsonb, 'branchPriced', true,$x$, $x$'listPrices', coalesce(bp.list_prices, '{}'::jsonb), 'branchPriced', true,$x$);
    if n = d then raise exception 'partners_more: branch_price_services not found'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('private.branch_service(uuid,public.services)'::regprocedure);
  if position('bp2.list_prices' in d) = 0 then
    n := replace(d, $x$s.list_prices := '{}'::jsonb;$x$,
      $x$s.list_prices := coalesce((select bp2.list_prices from public.branch_prices bp2 where bp2.shop_id = p_shop and bp2.branch_id = br and bp2.service_id = s.id), '{}'::jsonb);$x$);
    if n = d then raise exception 'partners_more: branch_service not found'; end if;
    execute n;
  end if;
end $patch$;

-- The layered download, kept to check the one-pass one: a branch-priced item keeps its branch list prices.
create or replace function private.get_ledger_layered(p_shop uuid) returns jsonb
language plpgsql stable set search_path to '' as $f$
declare prev text := coalesce(current_setting('psl.ledger', true), ''); result jsonb;
begin
  perform set_config('psl.ledger', 'on', true);
  result := public.get_ledger_before_min_order(p_shop);
  if result ? 'services' then
    result := jsonb_set(result, '{services}', (
      select coalesce(jsonb_agg(x.v || jsonb_build_object('minQuantity', coalesce(s.min_quantity, 0),
          'listPrices', case when x.v ? 'base' then coalesce(x.v->'listPrices', '{}'::jsonb) else coalesce(s.list_prices, '{}'::jsonb) end)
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
