-- Separate aggregate statements release their working memory between collections.
-- Keep the get_ledger field mappings, branch filters, and snapshot cursor contract.
-- Filter before aggregation on incremental sync. Never trim incremental checkouts.
create or replace function public.get_ledger_changes(p_shop uuid, p_since text default null, p_slim boolean default false)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  cur xid8 := pg_snapshot_xmin(pg_current_snapshot());
  since_xid xid8;
  key text;
  extra jsonb := '{}';
  v_services jsonb;
  v_materials jsonb;
  v_customers jsonb;
  v_jobs jsonb;
  v_payments jsonb;
  v_checkouts jsonb;
  v_drawerClosings jsonb;
  v_materialHistory jsonb;
  v_expenses jsonb;
  v_expenseHistory jsonb;
  v_saleAdjustments jsonb;
  v_materialWaste jsonb;
  v_quotations jsonb;
  v_reminders jsonb;
  prev text := coalesce(current_setting('psl.ledger', true), '');
  result jsonb;
  v record;
  own boolean := false;
  br boolean;
  keep text;
begin
  perform set_config('psl.ledger', 'on', true);
  if not public.is_shop_member(p_shop) then raise exception 'Business access denied'; end if;

  if public.my_subscription(p_shop)->>'restriction' = 'locked' then
    raise exception 'This business''s subscription has ended. Contact PrintShopLedger to renew.' using errcode = 'PSLSB';
  end if;
  since_xid := p_since::xid8;
  select * into v from private.branch_view(p_shop);
  br := coalesce(v.has_branches, false);
  keep := case when br then v.keep_branch end;
  -- A branch that keeps its own customers sees only those it serves.
  if br and keep is not null and keep <> 'main' then
    select exists (select 1 from public.business_settings b, jsonb_array_elements(coalesce(b.settings->'branches', '[]'::jsonb)) x
                   where b.shop_id = p_shop and x->>'id' = keep and x->>'customers' = 'own') into own;
  end if;

  v_services := (select coalesce(jsonb_agg(jsonb_build_object('id',id,'description',description,'materialId',material_id,'price',price,
        'shelfItem',shelf_item,'private',private,'costing',costing,'packPrices',pack_prices,'priceTiers',price_tiers,'customPrice',custom_price,
        'materialOptions',to_jsonb(material_options),'confirmStage',confirm_stage,'production',production,'variantGroup',variant_group,
        'variantName',variant_name,'archived',archived,'version',version,'createdBy',created_by,'createdByLabel',created_by_label,
        'createdAt',created_at,'modifiedBy',modified_by,'modifiedByLabel',modified_by_label,'modifiedAt',modified_at,'lastEventId',last_event_id,
        'icon',coalesce(icon,''),'category',coalesce(category,''),'code',coalesce(code,''),'tags',coalesce(tags,'[]'::jsonb),
        'soldAt',coalesce(sold_at,'[]'::jsonb),'minQuantity',coalesce(min_quantity,0),'listPrices',coalesce(list_prices,'{}'::jsonb))
      order by description,id), '[]'::jsonb) from public.services where shop_id=p_shop
        and (since_xid is null or sync_xid >= since_xid));

  v_materials := (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'available', available, 'minimumStock', minimum_stock,
        'measurementUnit', measurement_unit, 'requireSize', require_size, 'canSplit', can_split, 'archived', archived, 'version', version,
        'createdBy', created_by, 'createdByLabel', created_by_label, 'createdAt', created_at, 'modifiedBy', modified_by,
        'modifiedByLabel', modified_by_label, 'modifiedAt', modified_at, 'lastEventId', last_event_id)
        || case when cost_price is not null then jsonb_build_object('costPrice', cost_price) else '{}'::jsonb end
      order by created_at, id), '[]'::jsonb)
      from public.materials where shop_id = p_shop
        and (since_xid is null or sync_xid >= since_xid));

  v_customers := (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'address', c.address,
        'creditLimit', c.credit_limit, 'priceList', coalesce(c.price_list, ''), 'archived', c.archived, 'version', c.version, 'createdAt', c.created_at, 'createdBy', c.created_by,
        'createdByLabel', c.created_by_label, 'modifiedBy', c.modified_by, 'modifiedByLabel', c.modified_by_label, 'modifiedAt', c.modified_at,
        'lastEventId', c.last_event_id, 'calledAs', coalesce(c.called_as, ''), 'branchId', coalesce(c.branch_id, 'main'),
        'creditLimits', coalesce(c.credit_limits, '{}'::jsonb), 'linkedBranches', to_jsonb(coalesce(c.linked_branches, '{}'::text[])))
      order by c.created_at, c.id), '[]'::jsonb)
      from public.customers c where c.shop_id = p_shop
        and (since_xid is null or c.sync_xid >= since_xid)
        and (not own or coalesce(c.branch_id, 'main') = keep or keep = any(c.linked_branches)
          or exists (select 1 from public.jobs j where j.shop_id = p_shop and j.customer_id = c.id and j.branch_id = keep)
          or exists (select 1 from public.checkout_records k where k.shop_id = p_shop and k.customer_id = c.id and k.branch_id = keep)
          or exists (select 1 from public.payments p where p.shop_id = p_shop and p.customer_id = c.id and p.branch_id = keep)
          or exists (select 1 from public.quotations q where q.shop_id = p_shop and q.data->>'customerId' = c.id::text and q.branch_id = keep)));

  v_jobs := (select coalesce(jsonb_agg(j.metadata||jsonb_build_object('id',j.id,'customerId',j.customer_id,'service',j.service,
        'description',j.description,'amount',j.amount,'createdAt',j.created_at,'productionStatus',j.production_status,'version',j.version,
        'modifiedBy',j.modified_by,'modifiedByLabel',j.modified_by_label,'modifiedAt',j.modified_at,'lastEventId',j.last_event_id)
        || case when br and j.branch_id is not null then jsonb_build_object('branchId', j.branch_id) else '{}'::jsonb end
      order by j.created_at,j.id),'[]'::jsonb)
      from public.jobs j where j.shop_id=p_shop
        and (since_xid is null or j.sync_xid >= since_xid) and (keep is null or coalesce(j.branch_id,'main') = keep));

  v_payments := (select coalesce(jsonb_agg(x.v order by x.v->>'createdAt', x.v->>'id'), '[]'::jsonb) from (
      select jsonb_build_object('id',p.id,'customerId',p.customer_id,'amount',p.amount,'method',p.method,'paidOn',p.paid_on,
          'reference',p.reference,'createdAt',p.created_at,'walletUsed',p.wallet_used,'walletAdded',p.wallet_added,'checkoutId',p.checkout_id,
          'allocations',coalesce((select jsonb_agg(jsonb_build_object('jobId',a.job_id,'amount',a.amount) order by a.job_id)
            from public.payment_allocations a where a.shop_id=p_shop and a.payment_id=p.id),'[]'::jsonb))
        || case when cr.data ? 'methodLabel' then jsonb_build_object('methodLabel', cr.data->'methodLabel') else '{}'::jsonb end
        || case when sa.id is not null then jsonb_build_object('refundId', sa.id, 'methodLabel', sa.data->>'methodLabel') else '{}'::jsonb end
        || case when p.method_label is not null then jsonb_build_object('methodLabel', p.method_label) else '{}'::jsonb end
        || case when br and p.branch_id is not null then jsonb_build_object('branchId', p.branch_id) else '{}'::jsonb end v
      from public.payments p
      left join public.checkout_records cr on cr.shop_id=p_shop and cr.id=p.id
      left join public.sale_adjustments sa on sa.shop_id=p_shop and sa.id=p.id and sa.data->>'action'='sale.refunded'
      where p.shop_id=p_shop
        and (since_xid is null or p.sync_xid >= since_xid
        or cr.sync_xid >= since_xid
        or exists (select 1 from public.sale_adjustments adj where adj.shop_id=p_shop and adj.id=p.id and adj.sync_xid >= since_xid)) and (keep is null or coalesce(p.branch_id,'main') = keep)) x);

  v_checkouts := (select coalesce(jsonb_agg(data||jsonb_build_object('drawerClosingId',drawer_closing_id)
        || case when br and branch_id is not null then jsonb_build_object('branchId', branch_id) else '{}'::jsonb end
      order by created_at,id),'[]'::jsonb)
      from public.checkout_records where shop_id=p_shop
        and (since_xid is null or sync_xid >= since_xid) and (keep is null or coalesce(branch_id,'main') = keep));

  v_drawerClosings := (select coalesce(jsonb_agg(data
        || case when br and branch_id is not null then jsonb_build_object('branchId', branch_id) else '{}'::jsonb end
      order by closed_at,id),'[]'::jsonb)
      from public.drawer_closings where shop_id=p_shop
        and (since_xid is null or sync_xid >= since_xid) and (keep is null or coalesce(branch_id,'main') = keep));

  v_materialHistory := (select coalesce(jsonb_agg(x.v order by x.v->>'changedAt', x.v->>'id'), '[]'::jsonb) from (
      select jsonb_build_object('id',id,'materialId',material_id,'materialName',material_name,'measurementUnit',measurement_unit,
          'action',action,'beforeAvailable',before_available,'afterAvailable',after_available,'reason',reason,'changedBy',actor_id,
          'changedByLabel',actor_label,'changedAt',created_at,'before',before_values,'after',after_values,'detailsComplete',details_complete,
          'jobId',job_id,'checkoutId',checkout_id,'expenseId',expense_id)
        || case when br and branch_id is not null then jsonb_build_object('branchId', branch_id) else '{}'::jsonb end
        -- What the line moved at, by the server's valuation (Actual cost method).
        || case when unit_cost is not null then jsonb_build_object('unitCost', round(unit_cost, 4), 'costActual', coalesce(cost_actual, false)) else '{}'::jsonb end v
      from public.material_stock_changes where shop_id=p_shop
        and (since_xid is null or sync_xid >= since_xid) and (keep is null or coalesce(branch_id,'main') = keep)) x);

  v_expenses := (select coalesce(jsonb_agg(data
        || case when br and branch_id is not null then jsonb_build_object('branchId', branch_id) else '{}'::jsonb end
      order by data->>'incurredOn',id),'[]'::jsonb)
      from public.expenses where shop_id=p_shop
        and (since_xid is null or sync_xid >= since_xid) and (keep is null or coalesce(branch_id,'main') = keep));

  v_expenseHistory := (select coalesce(jsonb_agg(data order by data->>'changedAt',id),'[]'::jsonb) from public.expense_changes where shop_id=p_shop
        and (since_xid is null or sync_xid >= since_xid));

  v_saleAdjustments := (select coalesce(jsonb_agg(data||jsonb_build_object('drawerClosingId',drawer_closing_id)
        || case when br and branch_id is not null then jsonb_build_object('branchId', branch_id) else '{}'::jsonb end
      order by created_at,id),'[]'::jsonb)
      from public.sale_adjustments where shop_id=p_shop
        and (since_xid is null or sync_xid >= since_xid) and (keep is null or coalesce(branch_id,'main') = keep));

  v_materialWaste := (select coalesce(jsonb_agg(data
        || case when br and branch_id is not null then jsonb_build_object('branchId', branch_id) else '{}'::jsonb end
      order by created_at,id),'[]'::jsonb)
      from public.material_waste where shop_id=p_shop
        and (since_xid is null or sync_xid >= since_xid) and (keep is null or coalesce(branch_id,'main') = keep));

  v_quotations := (select coalesce(jsonb_agg(q.data
        || case when br and q.branch_id is not null then jsonb_build_object('branchId', q.branch_id) else '{}'::jsonb end
      order by q.data->>'createdAt', q.id), '[]'::jsonb)
      from public.quotations q where q.shop_id=p_shop
        and (since_xid is null or q.sync_xid >= since_xid) and (keep is null or coalesce(q.branch_id,'main') = keep));

  v_reminders := (select coalesce(jsonb_agg(r.data
        || case when br and r.branch_id is not null then jsonb_build_object('branchId', r.branch_id) else '{}'::jsonb end
      order by r.data->>'remindedAt', r.id), '[]'::jsonb)
      from public.customer_reminders r where r.shop_id=p_shop
        and (since_xid is null or r.sync_xid >= since_xid) and (keep is null or coalesce(r.branch_id,'main') = keep));

  if br then
    v_services := private.branch_price_services(p_shop, v_services);
    v_materials := private.location_materials(p_shop, v_materials);
  end if;
  if p_slim and since_xid is null then
    v_checkouts := private.slim_checkouts(v_checkouts, v_jobs);
  end if;

  foreach key in array array['payees','moneyAccounts','accountEntries','operationHistory','repeatingExpenses'] loop
    extra := extra || jsonb_build_object(key, (select coalesce(jsonb_agg(data order by data->>'modifiedAt', id), '[]'::jsonb)
      from public.business_operations_records where shop_id = p_shop and collection = key
        and (since_xid is null or sync_xid >= since_xid)));
  end loop;
  if v.has_branches and v.keep_branch is not null then
    extra := private.branch_accounts(p_shop, extra, v.keep_branch);
    extra := jsonb_set(extra, '{operationHistory}', private.branch_operation_history(p_shop, extra->'operationHistory',
      (select coalesce(jsonb_agg(d), '[]'::jsonb) from (select data d from public.business_operations_records where shop_id = p_shop and collection = 'moneyAccounts') a
        where coalesce(d->>'branch', 'main') in ('*', v.keep_branch))));
  end if;
  if v.has_branches then
    extra := extra || jsonb_build_object('locationStock', private.visible_location_stock(p_shop, v.keep_branch is null),
      'stockRequests', private.visible_stock_requests(p_shop, v.keep_branch is null));
  end if;

  extra := extra || private.valuation_for(p_shop, keep)
                 || private.team_for(p_shop, keep, since_xid)
                 || private.stock_for(p_shop, keep, since_xid);
  result := extra || jsonb_build_object(
    'services', v_services,
    'materials', v_materials,
    'customers', v_customers,
    'jobs', v_jobs,
    'payments', v_payments,
    'checkouts', v_checkouts,
    'drawerClosings', v_drawerClosings,
    'materialHistory', v_materialHistory,
    'expenses', v_expenses,
    'expenseHistory', v_expenseHistory,
    'saleAdjustments', v_saleAdjustments,
    'materialWaste', v_materialWaste,
    'quotations', v_quotations,
    'reminders', v_reminders
  );
  perform set_config('psl.ledger', prev, true);
  return jsonb_build_object('cursor', cur::text, 'full', since_xid is null, 'ledger', result);
end $$;
