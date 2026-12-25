-- Rollback-only fixture. Console audit C-8, C-9, C-20, C-21 (issue #320): risky console actions need a
-- reason, and a subscription payment recorded by mistake can be voided, putting the end date back.
begin;
do $test$
declare owner uuid := gen_random_uuid(); dev uuid := gen_random_uuid(); cashier uuid := gen_random_uuid(); shop uuid;
  m record; ends timestamptz; p jsonb; r jsonb; refused text;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, created_at)
  values (dev, 'sa-console@example.invalid', now(), '{}', now());
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Safe actions');
  perform test.add_member(shop, cashier, 'cashier', 'ada');
  insert into private.console_members(user_id, name, role) values (dev, 'Console', 'owner');
  select id, version, name, username into m from public.shop_members where shop_id = shop and user_id = cashier;
  perform set_config('request.jwt.claim.sub', dev::text, true);
  set local role authenticated;

  -- C-11: the staff list carries sign-in ids, which branch access is keyed by.
  if not exists (select 1 from jsonb_array_elements(public.console_business(shop)->'staff') x
      where x->>'userId' = cashier::text) then
    raise exception 'Staff sign-in id missing from the console';
  end if;
  -- C-8, C-9: no reason, no change.
  foreach refused in array array['archive', 'revoke', 'role'] loop
    begin
      if refused = 'role' then
        perform public.console_save_staff(shop, 'edit', jsonb_build_object('id', m.id, 'version', m.version,
          'name', m.name, 'username', m.username, 'role', 'admin'));
      else
        perform public.console_save_staff(shop, refused, jsonb_build_object('id', m.id, 'version', m.version));
      end if;
      raise exception 'Staff % went through without a reason', refused;
    exception when others then
      if sqlerrm <> 'Give a reason for this change.' then raise; end if;
    end;
  end loop;
  perform public.console_save_staff(shop, 'edit', jsonb_build_object('id', m.id, 'version', m.version,
    'name', m.name, 'username', m.username, 'role', 'admin', 'reason', 'Promoted by the owner'));
  reset role;
  if (select role from public.shop_members where id = m.id) <> 'admin' then raise exception 'Role not changed'; end if;
  set local role authenticated;
  if not exists (select 1 from jsonb_array_elements(public.console_activity(shop)) a
      where a->>'action' = 'staff.edit' and a->>'reason' = 'Promoted by the owner' and a->'details'->>'oldRole' = 'cashier') then
    raise exception 'Role change reason not in the Activity log';
  end if;
  -- Renaming without changing the role needs no reason.
  reset role;
  select version into m.version from public.shop_members where id = m.id;
  set local role authenticated;
  perform public.console_save_staff(shop, 'edit', jsonb_build_object('id', m.id, 'version', m.version,
    'name', 'Ada B', 'username', m.username, 'role', 'admin'));

  -- C-20: a payment that extended the subscription, voided: the end date goes back.
  perform public.console_save_subscription(shop, jsonb_build_object('status', 'active',
    'startsAt', now() - interval '20 days', 'expiresAt', now() + interval '10 days', 'graceDays', 3,
    'expiryMode', 'read_only', 'pagesOff', '[]'::jsonb, 'message', '', 'reason', ''));
  ends := (public.console_subscription(shop)->'subscription'->>'expiresAt')::timestamptz;
  p := public.console_record_payment(shop, jsonb_build_object('amount', 500000, 'paidOn', current_date,
    'method', 'Transfer', 'reference', 'T1', 'note', '', 'extendedTo', now() + interval '40 days'));
  begin
    perform public.console_void_payment(shop, (p->>'id')::uuid, '');
    raise exception 'Voided without a reason';
  exception when others then
    if sqlerrm not like 'Give a reason%' then raise; end if;
  end;
  r := public.console_void_payment(shop, (p->>'id')::uuid, 'Wrong amount typed');
  if not (r->>'endDateRestored')::boolean or (public.console_subscription(shop)->'subscription'->>'expiresAt')::timestamptz <> ends then
    raise exception 'End date not put back: %', r;
  end if;
  if (select (x->>'voidReason') from jsonb_array_elements(public.console_subscription(shop)->'payments') x
       where x->>'id' = p->>'id') <> 'Wrong amount typed' then
    raise exception 'Void not shown in the payment history';
  end if;
  begin
    perform public.console_void_payment(shop, (p->>'id')::uuid, 'Again');
    raise exception 'Voided twice';
  exception when others then
    if sqlerrm <> 'This payment is already void.' then raise; end if;
  end;
  -- A payment whose end date was changed since keeps that later date when voided.
  p := public.console_record_payment(shop, jsonb_build_object('amount', 500000, 'paidOn', current_date,
    'method', 'Transfer', 'reference', 'T2', 'note', '', 'extendedTo', now() + interval '40 days'));
  perform public.console_record_payment(shop, jsonb_build_object('amount', 500000, 'paidOn', current_date,
    'method', 'Transfer', 'reference', 'T3', 'note', '', 'extendedTo', now() + interval '70 days'));
  r := public.console_void_payment(shop, (p->>'id')::uuid, 'Recorded twice');
  if (r->>'endDateRestored')::boolean
     or (public.console_subscription(shop)->'subscription'->>'expiresAt')::timestamptz < now() + interval '69 days' then
    raise exception 'A later payment''s end date was undone: %', r;
  end if;

  -- C-21: suspending needs a reason.
  begin
    perform public.console_save_subscription(shop, jsonb_build_object('status', 'suspended',
      'startsAt', now() - interval '20 days', 'expiresAt', now() + interval '70 days', 'graceDays', 3,
      'expiryMode', 'read_only', 'pagesOff', '[]'::jsonb, 'message', '', 'reason', ''));
    raise exception 'Suspended without a reason';
  exception when others then
    if sqlerrm <> 'Give a reason: this locks the business now.' then raise; end if;
  end;
  perform public.console_save_subscription(shop, jsonb_build_object('status', 'suspended',
    'startsAt', now() - interval '20 days', 'expiresAt', now() + interval '70 days', 'graceDays', 3,
    'expiryMode', 'read_only', 'pagesOff', '[]'::jsonb, 'message', '', 'reason', 'Not paid after two reminders'));
  if public.console_subscription(shop)->'subscription'->>'status' <> 'suspended' then raise exception 'Not suspended'; end if;
  reset role;
  raise notice 'Console safe actions passed';
end $test$;
rollback;
