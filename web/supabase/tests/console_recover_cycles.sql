-- Rollback-only fixture. Codex's review of PR #353 (26 Dec 2026): removal backups across cycles.
-- Remove → recover → (months) → remove → recover: a used backup never becomes usable again, the
-- business always comes back suspended, and its identity, people, records, payments, other backups and
-- console history are kept. A backup made before the business's own row was saved also recovers.
begin;
do $test$
declare owner uuid := gen_random_uuid(); dev uuid := gen_random_uuid(); staff uuid := gen_random_uuid();
  shop uuid; first_backup uuid; second_backup uuid; manual uuid; born timestamptz; people jsonb; paid int; log_before int;
  third uuid; listed jsonb;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, created_at)
  values (dev, 'k2-cycles@example.invalid', now(), '{}', now());
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Comes and goes');
  update public.shops set currency = 'NGN', created_at = '2025-03-04 10:00+01' where id = shop;
  perform test.add_member(shop, staff, 'cashier', 'bisi');
  set local role authenticated;
  perform public.apply_customer_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'customer.created',
    'data', jsonb_build_object('id', gen_random_uuid(), 'name', 'First customer', 'phone', '08011112222', 'address', '',
      'creditLimit', 0, 'modifiedBy', owner, 'modifiedByLabel', 'Owner', 'modifiedAt', now())));
  reset role;
  insert into private.console_members(user_id, name, role) values (dev, 'Console', 'owner');
  insert into public.subscriptions(shop_id, status, expires_at, message) values (shop, 'active', now() + interval '30 days', 'Paid')
    on conflict (shop_id) do update set status = 'active', message = 'Paid';
  perform set_config('request.jwt.claim.sub', dev::text, true);
  manual := private.backup_business(shop, 'manual', 'Before the first removal');
  select created_at into born from public.shops where id = shop;
  select jsonb_agg(to_jsonb(m) order by m.user_id) into people from public.shop_members m where m.shop_id = shop;
  select count(*) into paid from public.subscription_payments where shop_id = shop;

  -- Removal 1. The backed-up subscription is made Active, as if it had been changed before the backup.
  set local role authenticated;
  perform public.console_request_removal(shop, 'Comes and goes', 'Closing');
  reset role;
  update private.business_removals set requested_at = now() - interval '8 days' where shop_id = shop;
  select count(*) into log_before from public.console_actions where shop_id = shop;
  set local role authenticated;
  first_backup := (public.console_remove_business(shop, 'Comes and goes')->>'backup')::uuid;
  reset role;
  update private.business_backup_rows set row = row || '{"status": "active", "message": "Paid"}'
    where backup_id = first_backup and tbl = 'public.subscriptions';
  set local role authenticated;
  perform public.console_recover_business(first_backup, 'Comes and goes', 'Came back');
  reset role;
  if (select status from public.subscriptions where shop_id = shop) <> 'suspended' then
    raise exception 'An active subscription in the backup brought the business back open';
  end if;
  if (select created_at from public.shops where id = shop) <> born then raise exception 'Its start date changed'; end if;
  if (select jsonb_agg(to_jsonb(m) order by m.user_id) from public.shop_members m where m.shop_id = shop) <> people then
    raise exception 'Its people are not as they were';
  end if;
  if (select count(*) from public.subscription_payments where shop_id = shop) <> paid then raise exception 'Payments not as they were'; end if;
  if (select shop_id from private.business_backups where id = manual) is distinct from shop then
    raise exception 'Its other backups are not linked to it again';
  end if;
  if (select count(*) from public.console_actions where shop_id = shop) < log_before then
    raise exception 'Its console history is not linked to it again';
  end if;

  -- New work after coming back, then removal 2, six months later.
  update private.business_backups set recovered_at = now() - interval '6 months', made_at = made_at - interval '6 months'
    where id = first_backup;
  insert into public.customers(shop_id, id, name, phone, address, created_at)
    select shop, gen_random_uuid(), 'Second customer', '08033334444', '', now();
  set local role authenticated;
  perform public.console_request_removal(shop, 'Comes and goes', 'Closing again');
  reset role;
  update private.business_removals set requested_at = now() - interval '8 days' where shop_id = shop;
  set local role authenticated;
  second_backup := (public.console_remove_business(shop, 'Comes and goes')->>'backup')::uuid;
  listed := public.console_removed_businesses();
  if exists (select 1 from jsonb_array_elements(listed) x where (x->>'id')::uuid = first_backup) then
    raise exception 'The used backup is offered again';
  end if;
  if not exists (select 1 from jsonb_array_elements(listed) x where (x->>'id')::uuid = second_backup) then
    raise exception 'The new backup is not offered';
  end if;
  begin
    perform public.console_recover_business(first_backup, 'Comes and goes', 'Old one by mistake');
    raise exception 'Recovered from the used backup';
  exception when others then
    if sqlerrm not like 'This backup already brought its business back on %' then raise; end if;
  end;
  perform public.console_recover_business(second_backup, 'Comes and goes', 'Came back again');
  reset role;
  if (select count(*) from public.customers where shop_id = shop and name in ('First customer', 'Second customer')) <> 2 then
    raise exception 'The second recovery lost records';
  end if;
  if (select count(*) from private.business_backups where shop_id = shop and recovered_at is not null) <> 2 then
    raise exception 'Both used backups should be marked used and linked';
  end if;

  -- An older backup: no row for the business itself, and nothing recording which business it was.
  set local role authenticated;
  perform public.console_request_removal(shop, 'Comes and goes', 'Closing a third time');
  reset role;
  update private.business_removals set requested_at = now() - interval '8 days' where shop_id = shop;
  set local role authenticated;
  third := (public.console_remove_business(shop, 'Comes and goes')->>'backup')::uuid;
  reset role;
  update private.business_backups set row_count = row_count + 1 where id = third;
  set local role authenticated;
  begin
    perform public.console_recover_business(third, 'Comes and goes', 'Incomplete backup check');
    raise exception 'Incomplete backup accepted';
  exception when others then
    if sqlerrm not like 'Recovery stopped: the backup is incomplete%' then raise; end if;
  end;
  reset role;
  update private.business_backups set row_count = row_count - 1 where id = third;
  delete from private.business_backup_rows where backup_id = third and tbl = 'public.shops';
  update private.business_backups set removed_shop = null, row_count = row_count - 1 where id = third;
  set local role authenticated;
  perform public.console_recover_business(third, 'Comes and goes', 'From an old backup');
  reset role;
  if (select name from public.shops where id = shop) is distinct from 'Comes and goes' then raise exception 'Old backup: business not back'; end if;
  if (select status from public.subscriptions where shop_id = shop) <> 'suspended' then raise exception 'Old backup: not suspended'; end if;
  if (select count(*) from public.customers where shop_id = shop) <> 2 then raise exception 'Old backup: records not back'; end if;
end $test$;
rollback;
