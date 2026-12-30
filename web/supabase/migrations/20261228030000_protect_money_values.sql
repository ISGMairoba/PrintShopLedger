-- Costs and selling prices are changed only by people allowed to (20261228020000_money_permissions), and
-- a device that is not shown a cost can never erase it: a change that leaves a cost out keeps the stored
-- one. Must be live before any download leaves costs out.
--   * A different cost or price from someone not allowed is refused (P0001: it waits on their device and
--     goes to review; nothing else is held up).
--   * The same cost, no cost, or an empty one keeps what is stored.
-- Recording what stock was bought for (a priced restock, an expense) is not a cost change: it stays with
-- the people who can add stock or expenses.

-- What an item or material change may do to money. Returns the change's data, with stored costs kept.
create or replace function private.guard_money_change(p_shop uuid, p_kind text, d jsonb, was jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $f$
declare r jsonb := private.money_rights(p_shop); c jsonb; kept jsonb;
  no_price constant text := 'You can''t change selling prices. Ask someone who can.';
  no_cost constant text := 'You can''t change costs. Ask someone who can.';
begin
  if p_kind in ('service.created', 'service.updated') then
    if not (r->>'editPrices')::boolean then
      if p_kind = 'service.created' then
        if coalesce(d->'price', '0') <> '0' or coalesce(nullif(d->'packPrices', 'null'), '[]') <> '[]'
           or coalesce(nullif(d->'priceTiers', 'null'), '[]') <> '[]' then raise exception '%', no_price; end if;
      elsif d->'price' is distinct from was->'price'
         or (d ? 'packPrices' and coalesce(nullif(d->'packPrices', 'null'), '[]') <> coalesce(nullif(was->'pack_prices', 'null'), '[]'))
         or (d ? 'priceTiers' and coalesce(nullif(d->'priceTiers', 'null'), '[]') <> coalesce(nullif(was->'price_tiers', 'null'), '[]'))
         or (d ? 'customPrice' and d->'customPrice' is distinct from was->'custom_price') then
        raise exception '%', no_price;
      end if;
    end if;
    if not (r->>'editCosts')::boolean then
      c := nullif(d->'costing', 'null');
      if p_kind = 'service.created' then
        if c ? 'amount' then raise exception '%', no_cost; end if;
      elsif d ? 'costing' then
        kept := coalesce(nullif(was->'costing', 'null'), '{}');
        if c ? 'amount' and (c->'amount' is distinct from kept->'amount' or c->'per' is distinct from kept->'per') then
          raise exception '%', no_cost;
        end if;
        -- The formula name is theirs to change; the cost stays as stored.
        kept := (kept - 'key') || case when c ? 'key' then jsonb_build_object('key', c->'key') else '{}' end;
        d := jsonb_set(d, '{costing}', case when kept = '{}' then 'null' else kept end);
      end if;
    end if;
  elsif p_kind = 'service.display_set' then
    if d ? 'listPrices' and not (r->>'editPrices')::boolean
       and coalesce(nullif(d->'listPrices', 'null'), '{}') <> coalesce(nullif(was->'list_prices', 'null'), '{}') then
      raise exception '%', no_price;
    end if;
  elsif p_kind in ('material.created', 'material.updated') and d ? 'costPrice' and not (r->>'editCosts')::boolean then
    if d->'costPrice' <> 'null' and d->'costPrice' is distinct from was->'cost_price' then raise exception '%', no_cost; end if;
    d := d - 'costPrice';
  end if;
  return d;
end $f$;

create or replace function private.assert_money_right(p_shop uuid, p_right text) returns void
language plpgsql stable security definer set search_path = '' as $f$
begin
  if not (private.money_rights(p_shop)->>p_right)::boolean then
    raise exception '%', case p_right when 'editPrices' then 'You can''t change selling prices. Ask someone who can.'
      else 'You can''t change costs. Ask someone who can.' end;
  end if;
end $f$;
revoke all on function private.guard_money_change(uuid, text, jsonb, jsonb), private.assert_money_right(uuid, text)
  from public, anon, authenticated;

create or replace function pg_temp.patch(f text, find text, put text) returns void language plpgsql as $f$
declare src text := pg_get_functiondef(f::regprocedure);
begin
  if (length(src) - length(replace(src, find, ''))) / length(find) <> 1 then
    raise exception '% changed; review the money protection migration', f;
  end if;
  execute replace(src, find, put);
end $f$;

do $mig$
declare f text;
begin
  perform pg_temp.patch('public.apply_service_event(uuid,jsonb)',
    $a$  if v_kind in ('service.created','service.updated') then$a$,
    $b$  v_data := private.guard_money_change(p_shop, v_kind, v_data, case when v_service_exists then to_jsonb(v_service) end);
  if v_kind in ('service.created','service.updated') then$b$);
  perform pg_temp.patch('public.apply_service_display_event(uuid,jsonb)',
    $a$  if d ? 'listPrices' and not private.valid_list_prices(d->'listPrices')$a$,
    $b$  d := private.guard_money_change(p_shop, 'service.display_set', d, to_jsonb(s));
  if d ? 'listPrices' and not private.valid_list_prices(d->'listPrices')$b$);
  perform pg_temp.patch('public.apply_material_event(uuid,jsonb)',
    $a$  insert into public.ledger_events(shop_id, id, actor_id, payload) values(p_shop, v_event, v_user, p_event);$a$,
    $b$  v_data := private.guard_money_change(p_shop, v_kind, v_data, to_jsonb(v_material));
  insert into public.ledger_events(shop_id, id, actor_id, payload) values(p_shop, v_event, v_user, p_event);$b$);
  foreach f in array array['public.set_branch_price(uuid,uuid,bigint)', 'public.set_branch_list_prices(uuid,uuid,jsonb)'] loop
    perform pg_temp.patch(f, $a$  if br is null then raise exception$a$,
      $b$  perform private.assert_money_right(p_shop, 'editPrices');
  if br is null then raise exception$b$);
  end loop;
  -- Moving stock carries the cost the server knows. A device's own figure (used only when the sending
  -- place has none) counts only from someone who may change costs.
  foreach f in array array['public.transfer_stock(uuid,uuid,uuid,text,text,numeric,text,numeric,boolean)',
                           'public.transfer_stock(uuid,uuid,text,text,numeric,text,numeric,boolean)'] loop
    perform pg_temp.patch(f, $a$  if p_from = p_to then raise exception 'Choose two different locations'; end if;$a$,
      $b$  if p_from = p_to then raise exception 'Choose two different locations'; end if;
  if p_unit_cost is not null and not (private.money_rights(p_shop)->>'editCosts')::boolean then p_unit_cost := null; end if;$b$);
  end loop;
end $mig$;

-- Pricing templates hold costs and the selling rule: changing one needs both permissions. (Permissions
-- as they were before this save, so nobody gains them in the same step.)
create or replace function private.guard_template_change() returns trigger
language plpgsql security definer set search_path = '' as $f$
declare r jsonb;
begin
  if auth.uid() is null or not exists (select 1 from public.shop_members m where m.shop_id = new.shop_id and m.user_id = auth.uid()) then
    return new;
  end if;
  if (select jsonb_object_agg(x.at, x.t) from private.all_templates(old.settings) x)
     is distinct from (select jsonb_object_agg(x.at, x.t) from private.all_templates(new.settings) x) then
    r := private.money_rights(new.shop_id);
    if not ((r->>'editCosts')::boolean and (r->>'editPrices')::boolean) then
      raise exception 'Pricing templates hold costs and prices. Ask someone who can change both.';
    end if;
  end if;
  return new;
end $f$;

-- Each list of pricing templates in the settings: the business's ('') and each branch's own.
create or replace function private.all_templates(s jsonb) returns table (at text, t jsonb)
language sql immutable set search_path = '' as $f$
  select '', coalesce(s #> '{pricing,templates}', '[]') union all
  select e.key, e.value #> '{pricing,pricing,templates}'
    from jsonb_each(case when jsonb_typeof(s->'branchSettings') = 'object' then s->'branchSettings' else '{}' end) e
   where e.value #> '{pricing,pricing,templates}' is not null
$f$;
revoke all on function private.guard_template_change(), private.all_templates(jsonb) from public, anon, authenticated;
drop trigger if exists b_template_change on public.business_settings;
create trigger b_template_change before update of settings on public.business_settings
  for each row execute function private.guard_template_change();
