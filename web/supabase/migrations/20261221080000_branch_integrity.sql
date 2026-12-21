-- Keep local checkout replay and server validation aligned with checkout_account_token.
-- Patch the composed functions in place, retaining all existing grants and checks.
do $migration$
declare
  def text;
  needle text;
  scope text := $s$coalesce(private.request_branch(p_shop), 'main')$s$;
begin
  def := pg_get_functiondef('public.apply_checkout_event(uuid,jsonb)'::regprocedure);
  needle := 'perform 1 from public.shops where id=p_shop for update;';
  if position(needle in def) = 0 then raise exception 'Shop lock anchor missing'; end if;
  def := replace(def, needle, needle || $s$
  if coalesce(nullif(btrim(current_setting('request.headers',true)::json->>'x-psl-branch'),''),'main')
       <> coalesce(private.request_branch(p_shop),'main')
     or not private.works_in(p_shop,coalesce(private.request_branch(p_shop),'main')) then
    raise exception 'Choose an active branch assigned to you.';
  end if;
  if exists (select 1 from public.business_settings s,
      jsonb_array_elements(s.settings->'branches') b where s.shop_id=p_shop
      and b->>'id'=private.request_branch(p_shop) and b->>'kind'='store') then
    raise exception 'Choose a sales branch. Stores only hold stock.';
  end if;$s$);
  foreach needle in array array[
    'into wallet from public.payments where shop_id=p_shop and customer_id=c;',
    'into debt from public.jobs j where j.shop_id=p_shop and j.customer_id=c;',
    'into job from public.jobs where shop_id=p_shop and id=item_id and customer_id=c;'
  ] loop
    if position(needle in def) = 0 then raise exception 'Checkout scope anchor missing: %', needle; end if;
    def := replace(def, needle, left(needle,-1) || ' and coalesce(branch_id,''main'')=' || scope || ';');
  end loop;
  execute def;

  def := pg_get_functiondef('public.apply_stock_count_event(uuid,jsonb)'::regprocedure);
  needle := $s$and collection = 'stockCounts' and id = (d->>'id')::uuid for update;$s$;
  if position(needle in def) = 0 then raise exception 'Count anchor missing'; end if;
  def := replace(def, needle, needle || $s$
  if found and coalesce(existing.branch_id,'main') <> coalesce(loc,'main') then
    raise exception 'This count belongs to another location.' using errcode = 'PT409';
  end if;$s$);
  execute def;

  def := pg_get_functiondef('private.team_payout'::regproc);
  needle := $s$e.id = (d->>'expenseId')::uuid$s$;
  if position(needle in def) = 0 then raise exception 'Expense anchor missing'; end if;
  def := replace(def, needle, needle || ' and coalesce(e.branch_id,''main'')=' || scope);
  needle := $s$'version', 1), null);$s$;
  if position(needle in def) = 0 then raise exception 'Payout anchor missing'; end if;
  def := replace(def, needle, $s$'version', 1, 'branchId', coalesce(private.request_branch(p_shop),'main')), private.request_branch(p_shop));$s$);
  execute def;

  -- Older payments may be located through their expense. Never assign an
  -- unlinked historical deduction to a particular branch by guessing.
  def := pg_get_functiondef('private.team_for'::regproc);
  needle := $s$jsonb_agg(r.data order by r.data->>'paidOn'$s$;
  if position(needle in def) = 0 then raise exception 'Team download anchor missing'; end if;
  def := replace(def, needle, $s$jsonb_agg(r.data || jsonb_build_object('branchId', origin.branch)
        order by r.data->>'paidOn'$s$);
  needle := $s$where r.shop_id = p_shop and r.collection = 'teamPayouts'$s$;
  if position(needle in def) = 0 then raise exception 'Team scope anchor missing'; end if;
  def := replace(def, needle, $s$left join public.expenses e on e.shop_id = r.shop_id
        and r.collection = 'teamPayouts' and e.id = nullif(r.data->>'expenseId','')::uuid
        cross join lateral (select coalesce(r.branch_id, r.data->>'branchId',
          case when e.id is not null then coalesce(e.branch_id,'main') end) as branch) origin
        where r.shop_id = p_shop and r.collection = 'teamPayouts'
          and (p_keep is null or origin.branch = p_keep or origin.branch is null)$s$);
  execute def;
end
$migration$;
