-- Snapshot each new extension. No historical payment or subscription is rewritten.
alter table public.subscription_payments add column previous_status text, add column prior_extension uuid;
alter table public.subscriptions add column last_extension uuid;

CREATE OR REPLACE FUNCTION public.console_record_payment(p_shop uuid, p_payment jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ext timestamptz := nullif(p_payment->>'extendedTo', '')::timestamptz;
  rec public.subscription_payments%rowtype;
  intent uuid;
  prior public.subscriptions%rowtype;
begin
  perform private.require_console();
  perform 1 from public.shops where id = p_shop for update;
  if not found then raise exception 'Business not found.'; end if;
  if exists(select 1 from private.business_removals where shop_id=p_shop) then
    raise exception 'Cancel the scheduled removal before changing billing.';
  end if;
  begin
    intent := nullif(p_payment->>'intentId', '')::uuid;
  exception when others then raise exception 'Invalid payment id.';
  end;
  if intent is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_shop::text || intent::text, 0));
    select * into rec from public.subscription_payments where shop_id = p_shop and intent_id = intent;
    if found then
      if rec.voided_at is not null then raise exception 'This payment was voided. Review payment history.'; end if;
      if row(rec.amount, rec.paid_on, rec.method, rec.reference, rec.note, rec.extended_to)
         is distinct from row((p_payment->>'amount')::bigint, (p_payment->>'paidOn')::date,
           btrim(coalesce(p_payment->>'method','')), btrim(coalesce(p_payment->>'reference','')),
           btrim(coalesce(p_payment->>'note','')), ext) then
        raise exception 'A different payment was already saved for this attempt. Review payment history before starting again.';
      end if;
      return jsonb_build_object('id', rec.id, 'receiptNo', rec.receipt_no, 'repeated', true); end if;
  end if;
  select * into prior from public.subscriptions where shop_id=p_shop for update;
  if p_payment ? 'expectedPlan' and (p_payment->>'expectedPlan') is distinct from prior.plan_id then
    raise exception 'The plan changed. Reload billing before recording payment.';
  end if;
  if (p_payment ? 'expectedStatus' and (p_payment->>'expectedStatus') is distinct from prior.status)
     or (p_payment ? 'expectedExpiry' and (p_payment->>'expectedExpiry')::timestamptz is distinct from prior.expires_at) then
    raise exception 'Subscription changed. Reopen the Subscription tab before recording payment.';
  end if;
  if ext is not null and ext <= prior.expires_at then
    raise exception 'Extend beyond the current end date or leave the extension blank.';
  end if;
  if ext is not null and ext <= now() then raise exception 'Extend to a date in the future.'; end if;
  insert into public.subscription_payments (shop_id, amount, paid_on, method, reference, extended_to, note, recorded_by,
                                            plan_name, intent_id, previous_expires_at, previous_status, prior_extension)
  values (p_shop, (p_payment->>'amount')::bigint, (p_payment->>'paidOn')::date, btrim(coalesce(p_payment->>'method', '')),
    btrim(coalesce(p_payment->>'reference', '')), ext, btrim(coalesce(p_payment->>'note', '')), auth.uid(),
    coalesce((select p.name from public.subscriptions s join public.plans p on p.id = s.plan_id where s.shop_id = p_shop), ''),
    intent, case when ext is not null then prior.expires_at end,
    case when ext is not null then coalesce(prior.status,'absent') end, prior.last_extension)
  returning * into rec;
  if ext is not null then
    insert into public.subscriptions as s (shop_id, status, expires_at, updated_by, last_extension) values (p_shop, 'active', ext, auth.uid(), rec.id)
    on conflict (shop_id) do update set last_extension = rec.id, expires_at = ext, status = 'active', updated_by = auth.uid(), updated_at = now();
  end if;
  perform private.console_log(p_shop, 'subscription.payment', p_payment || jsonb_build_object('receiptNo', rec.receipt_no));
  return jsonb_build_object('id', rec.id, 'receiptNo', rec.receipt_no);
end $function$
;

CREATE OR REPLACE FUNCTION public.console_save_subscription(p_shop uuid, p_sub jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare before jsonb;
begin
  perform private.require_console();
  perform 1 from public.shops where id = p_shop for update;
  if not found then raise exception 'Business not found.'; end if;
  if exists(select 1 from private.business_removals where shop_id=p_shop) then
    raise exception 'Cancel the scheduled removal before changing billing.';
  end if;
  if p_sub->>'planId' is not null and not exists (select 1 from public.plans where id = p_sub->>'planId') then raise exception 'Choose a plan from the list.'; end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(p_sub->'pagesOff', '[]'::jsonb)) x(page)
      where x.page not in ('Dashboard','Reports','Point of Service','Quotations','Pricing Templates','My Sales','Jobs','Customers',
        'Payment Reminders','Payments','Expenses','Payees','Accounts','Materials','Services','Edit Products','Stock History','Print Settings','Users',
        'My Account','Business Settings','Conflict Inbox','Sale Adjustments','Material Waste')) then
    raise exception 'Choose pages from the list.';
  end if;
  select to_jsonb(s) into before from public.subscriptions s where s.shop_id = p_shop for update;
  if (p_sub ? 'expectedPlan' and (p_sub->>'expectedPlan') is distinct from (before->>'plan_id'))
     or (p_sub ? 'expectedStatus' and (p_sub->>'expectedStatus') is distinct from (before->>'status'))
     or (p_sub ? 'expectedExpiry' and (p_sub->>'expectedExpiry')::timestamptz is distinct from (before->>'expires_at')::timestamptz) then
    raise exception 'Subscription changed. Reopen the Subscription tab before saving.';
  end if;
  if (p_sub->>'status' = 'suspended' or (p_sub->>'expiresAt')::timestamptz < now())
     and length(btrim(coalesce(p_sub->>'reason', ''))) < 3 then
    raise exception 'Give a reason: this locks the business now.';
  end if;
  insert into public.subscriptions as s (shop_id, plan_id, status, starts_at, expires_at, grace_days, expiry_mode, pages_off, message, max_devices, max_branches, updated_by, updated_at)
  values (p_shop, p_sub->>'planId', coalesce(p_sub->>'status', 'active'), coalesce((p_sub->>'startsAt')::timestamptz, now()),
    (p_sub->>'expiresAt')::timestamptz, coalesce((p_sub->>'graceDays')::integer, 3), coalesce(p_sub->>'expiryMode', 'read_only'),
    array(select jsonb_array_elements_text(coalesce(p_sub->'pagesOff', '[]'::jsonb))), btrim(coalesce(p_sub->>'message', '')),
    nullif(p_sub->>'maxDevices', '')::integer, nullif(p_sub->>'maxBranches', '')::integer, auth.uid(), now())
  on conflict (shop_id) do update set
    last_extension = case when s.expires_at is not distinct from excluded.expires_at
      and s.status = excluded.status and s.plan_id is not distinct from excluded.plan_id then s.last_extension end,
    plan_id = excluded.plan_id, status = excluded.status, starts_at = excluded.starts_at,
    expires_at = excluded.expires_at, grace_days = excluded.grace_days, expiry_mode = excluded.expiry_mode,
    pages_off = excluded.pages_off, message = excluded.message, max_devices = excluded.max_devices, max_branches = excluded.max_branches,
    updated_by = excluded.updated_by, updated_at = now();
  perform private.console_log(p_shop, 'subscription.saved', jsonb_build_object('before', before, 'after', p_sub), nullif(btrim(coalesce(p_sub->>'reason', '')), ''));
end $function$
;

CREATE OR REPLACE FUNCTION public.console_void_payment(p_shop uuid, p_payment uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare rec public.subscription_payments%rowtype; restored boolean := false;
  base public.subscription_payments%rowtype;
  prev public.subscription_payments%rowtype;
begin
  perform private.require_console();
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for voiding this payment.'; end if;
  perform 1 from public.shops where id = p_shop for update;
  if not found then raise exception 'Business not found.'; end if;
  if exists(select 1 from private.business_removals where shop_id=p_shop) then
    raise exception 'Cancel the scheduled removal before changing billing.';
  end if;
  select * into rec from public.subscription_payments where shop_id = p_shop and id = p_payment for update;
  if not found then raise exception 'Payment not found.'; end if;
  if rec.voided_at is not null then raise exception 'This payment is already void.'; end if;
  update public.subscription_payments set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason)
   where id = rec.id;
  -- A manual change to plan, status or end date breaks the payment chain.
  -- Legacy payments lack a reliable prior status. Leave those terms for manual review.
  if rec.extended_to is not null and exists (select 1 from public.subscriptions s
       where s.shop_id=p_shop and s.last_extension=rec.id and s.expires_at=rec.extended_to and s.status='active') then
    base := rec;
    while base.prior_extension is not null loop
      select * into prev from public.subscription_payments where shop_id=p_shop and id=base.prior_extension;
      exit when not found or prev.voided_at is null;
      base := prev;
    end loop;
    if base.previous_status='absent' then
      delete from public.subscriptions where shop_id=p_shop;
    else
      update public.subscriptions set expires_at=base.previous_expires_at, status=base.previous_status,
        last_extension=base.prior_extension, updated_by=auth.uid(), updated_at=now() where shop_id=p_shop;
    end if;
    restored := true;
  end if;
  perform private.console_log(p_shop, 'subscription.payment_voided', jsonb_build_object('receiptNo', rec.receipt_no,
    'amount', rec.amount, 'paidOn', rec.paid_on, 'endDateRestored', restored, 'restoredStatus', base.previous_status, 'restoredTo', base.previous_expires_at),
    btrim(p_reason));
  return jsonb_build_object('endDateRestored', restored, 'expiresAt', case when restored then base.previous_expires_at end);
end $function$
;
