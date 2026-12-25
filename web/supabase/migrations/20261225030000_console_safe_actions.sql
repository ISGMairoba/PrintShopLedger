-- Console audit C-8, C-9, C-20, C-21 (issue #320): risky console actions need a reason, and a
-- subscription payment recorded by mistake can be voided.

-- C-8, C-9: archiving staff, removing their access and changing their role need a reason, kept in
-- the Activity log.
create or replace function public.console_save_staff(p_shop uuid, p_action text, p_data jsonb) returns void
language plpgsql security definer set search_path to '' as $f$
declare who text; old_role text; why text := nullif(btrim(coalesce(p_data->>'reason', '')), '');
begin
  perform private.require_console();
  if p_action = 'create' then raise exception 'Use the console to add staff.'; end if;
  select name, role into who, old_role from public.shop_members where shop_id = p_shop and id = (p_data->>'id')::uuid;
  if why is null and (p_action in ('archive', 'revoke')
      or (p_action = 'edit' and p_data ? 'role' and p_data->>'role' is distinct from old_role)) then
    raise exception 'Give a reason for this change.';
  end if;
  perform public.save_shop_user_internal(p_shop, p_action, p_data - 'reason');
  perform private.console_log(p_shop, 'staff.' || p_action, jsonb_build_object('staff', who, 'id', p_data->>'id',
    'role', p_data->>'role', 'name', p_data->>'name', 'username', p_data->>'username', 'oldRole', old_role), why);
end $f$;

-- C-20: void a payment recorded by mistake. It stays in the history, marked void with the reason.
-- When it extended the subscription and nothing changed the end date since, the end date goes back.
alter table public.subscription_payments
  add column if not exists previous_expires_at timestamptz,
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid,
  add column if not exists void_reason text;

create or replace function public.console_record_payment(p_shop uuid, p_payment jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare
  ext timestamptz := nullif(p_payment->>'extendedTo', '')::timestamptz;
  rec public.subscription_payments%rowtype;
  intent uuid;
  before_end timestamptz := (select s.expires_at from public.subscriptions s where s.shop_id = p_shop);
begin
  perform private.require_console();
  if not exists (select 1 from public.shops where id = p_shop) then raise exception 'Business not found.'; end if;
  begin
    intent := nullif(p_payment->>'intentId', '')::uuid;
  exception when others then raise exception 'Invalid payment id.';
  end;
  -- The same payment sent again: what was recorded, nothing new.
  if intent is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_shop::text || intent::text, 0));
    select * into rec from public.subscription_payments where shop_id = p_shop and intent_id = intent;
    if found then return jsonb_build_object('id', rec.id, 'receiptNo', rec.receipt_no, 'repeated', true); end if;
  end if;
  if ext is not null and ext <= now() then raise exception 'Extend to a date in the future.'; end if;
  insert into public.subscription_payments (shop_id, amount, paid_on, method, reference, extended_to, note, recorded_by,
                                            plan_name, intent_id, previous_expires_at)
  values (p_shop, (p_payment->>'amount')::bigint, (p_payment->>'paidOn')::date, btrim(coalesce(p_payment->>'method', '')),
    btrim(coalesce(p_payment->>'reference', '')), ext, btrim(coalesce(p_payment->>'note', '')), auth.uid(),
    coalesce((select p.name from public.subscriptions s join public.plans p on p.id = s.plan_id where s.shop_id = p_shop), ''),
    intent, case when ext is not null then before_end end)
  returning * into rec;
  if ext is not null then
    insert into public.subscriptions as s (shop_id, status, expires_at, updated_by) values (p_shop, 'active', ext, auth.uid())
    on conflict (shop_id) do update set expires_at = ext, status = 'active', updated_by = auth.uid(), updated_at = now();
  end if;
  perform private.console_log(p_shop, 'subscription.payment', p_payment || jsonb_build_object('receiptNo', rec.receipt_no));
  return jsonb_build_object('id', rec.id, 'receiptNo', rec.receipt_no);
end $f$;

create or replace function public.console_void_payment(p_shop uuid, p_payment uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare rec public.subscription_payments%rowtype; restored boolean := false;
begin
  perform private.require_console();
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for voiding this payment.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_shop::text || 'subscription', 0));
  select * into rec from public.subscription_payments where shop_id = p_shop and id = p_payment for update;
  if not found then raise exception 'Payment not found.'; end if;
  if rec.voided_at is not null then raise exception 'This payment is already void.'; end if;
  update public.subscription_payments set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason)
   where id = rec.id;
  -- Put the end date back only when this payment set the current one.
  if rec.extended_to is not null and exists (select 1 from public.subscriptions s
       where s.shop_id = p_shop and s.expires_at = rec.extended_to)
     and not exists (select 1 from public.subscription_payments x where x.shop_id = p_shop and x.id <> rec.id
       and x.voided_at is null and x.extended_to = rec.extended_to) then
    update public.subscriptions set expires_at = rec.previous_expires_at, updated_by = auth.uid(), updated_at = now()
     where shop_id = p_shop;
    restored := true;
  end if;
  perform private.console_log(p_shop, 'subscription.payment_voided', jsonb_build_object('receiptNo', rec.receipt_no,
    'amount', rec.amount, 'paidOn', rec.paid_on, 'endDateRestored', restored, 'restoredTo', rec.previous_expires_at),
    btrim(p_reason));
  return jsonb_build_object('endDateRestored', restored, 'expiresAt', case when restored then rec.previous_expires_at end);
end $f$;

revoke all on function public.console_void_payment(uuid,uuid,text) from public, anon;
grant execute on function public.console_void_payment(uuid,uuid,text) to authenticated;

-- Payment history shows void payments and why.
do $mig$
declare src text; out text;
begin
  src := pg_get_functiondef('public.console_subscription(uuid)'::regprocedure);
  out := regexp_replace(src, E'''recordedAt'',\\s*x\\.recorded_at,',
    $r$'recordedAt', x.recorded_at, 'voidedAt', x.voided_at, 'voidReason', x.void_reason, $r$);
  if out = src then raise exception 'console_subscription changed; review the safe actions migration'; end if;
  execute out;
end $mig$;

-- C-21: a save that suspends the business or ends it in the past needs a reason.
do $mig$
declare src text; out text;
begin
  src := pg_get_functiondef('public.console_save_subscription(uuid,jsonb)'::regprocedure);
  out := regexp_replace(src,
    E'(select\\s+to_jsonb\\(s\\)\\s+into\\s+before\\s+from\\s+public\\.subscriptions\\s+s\\s+where\\s+s\\.shop_id\\s*=\\s*p_shop;)',
    E'\\1\n  if (p_sub->>''status'' = ''suspended'' or (p_sub->>''expiresAt'')::timestamptz < now())\n'
    || E'     and length(btrim(coalesce(p_sub->>''reason'', ''''))) < 3 then\n'
    || E'    raise exception ''Give a reason: this locks the business now.'';\n  end if;');
  if out = src then raise exception 'console_save_subscription changed; review the safe actions migration'; end if;
  execute out;
end $mig$;
