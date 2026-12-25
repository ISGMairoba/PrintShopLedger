-- Rollback-only fixture. Console audit C-18, C-19 (issue #320): a console owner resets a business's
-- data; everything removed is in a server backup first, and the business, people and plan stay.
begin;
do $test$
declare owner uuid := gen_random_uuid(); dev uuid := gen_random_uuid(); support uuid := gen_random_uuid();
  cashier uuid := gen_random_uuid(); staff uuid := gen_random_uuid(); shop uuid; other uuid; c uuid := gen_random_uuid(); r jsonb; b jsonb; msg text;
  kept_before int;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, created_at)
  values (dev, 'rb-console@example.invalid', now(), '{}', now()), (support, 'rb-support@example.invalid', now(), '{}', now());
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Reset me');
  other := test.new_shop('Keep me', cashier);
  perform set_config('request.jwt.claim.sub', owner::text, true);
  perform test.add_member(shop, staff, 'cashier', 'zubi');
  insert into private.console_members(user_id, name, role) values (dev, 'Console', 'owner'), (support, 'Helper', 'support');
  set local role authenticated;
  perform public.apply_customer_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'customer.created',
    'data', jsonb_build_object('id', c, 'name', 'Ada', 'phone', '0801', 'address', '', 'creditLimit', 0, 'modifiedBy', owner)));
  perform set_config('request.jwt.claim.sub', cashier::text, true);
  perform public.apply_customer_event(other, jsonb_build_object('id', gen_random_uuid(), 'kind', 'customer.created',
    'data', jsonb_build_object('id', gen_random_uuid(), 'name', 'Bola', 'phone', '0802', 'address', '', 'creditLimit', 0,
      'modifiedBy', cashier)));
  reset role;
  insert into public.subscriptions(shop_id, status, expires_at) values (shop, 'active', now() + interval '30 days');
  kept_before := (select count(*) from public.shop_members where shop_id = shop);

  set local role authenticated;
  -- Support can't reset; an owner must type the name and give a reason.
  perform set_config('request.jwt.claim.sub', support::text, true);
  begin
    perform public.console_reset_business(shop, 'Reset me', 'Testing');
    raise exception 'Support reset a business';
  exception when others then
    if sqlerrm <> 'Only the console owner can do this.' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub', dev::text, true);
  begin
    perform public.console_reset_business(shop, 'Reset', 'Testing');
    raise exception 'Reset with the wrong name';
  exception when others then
    if sqlerrm <> 'Type the business name exactly to reset it.' then raise; end if;
  end;
  begin
    perform public.console_reset_business(shop, 'Reset me', '');
    raise exception 'Reset without a reason';
  exception when others then
    if sqlerrm <> 'Give a reason for resetting this business.' then raise; end if;
  end;

  r := public.console_reset_business(shop, 'Reset me', 'Start again with real data');
  b := public.console_business_backups(shop)->0;
  if b->>'id' <> r->>'backup' or (b->>'rows')::int <> (r->>'rows')::int or (b->>'rows')::int < 2
     or b->>'kind' <> 'reset' or b->>'reason' <> 'Start again with real data' or b->>'madeBy' <> 'Console' then
    raise exception 'Backup not listed as made: % %', r, b;
  end if;
  reset role;
  if exists (select 1 from public.customers where shop_id = shop) then raise exception 'Customers not removed'; end if;
  if exists (select 1 from public.business_settings where shop_id = shop) then raise exception 'Settings not reset'; end if;
  if (select count(*) from public.business_operations_records where shop_id = shop and collection = 'moneyAccounts') <> 2 then
    raise exception 'Default accounts not made again';
  end if;
  if (select count(*) from public.shop_members where shop_id = shop) <> kept_before
     or not exists (select 1 from public.subscriptions where shop_id = shop) then
    raise exception 'People or plan lost';
  end if;
  if not exists (select 1 from private.business_backup_rows x where x.backup_id = (r->>'backup')::uuid
      and x.tbl = 'public.customers' and x.row->>'name' = 'Ada') then
    raise exception 'Customer not in the backup';
  end if;
  if not exists (select 1 from public.customers where shop_id = other) then raise exception 'Another business was touched'; end if;
  if not exists (select 1 from private.ledger_resets where shop_id = shop) then raise exception 'Devices not told to download again'; end if;
  if not exists (select 1 from public.console_actions where shop_id = shop and action = 'business.reset'
      and reason = 'Start again with real data') then
    raise exception 'Reset not in the Activity log';
  end if;
  -- C-15: after the reset the console can save settings again, starting from version 0.
  perform set_config('request.jwt.claim.sub', dev::text, true);
  set local role authenticated;
  if public.console_business_settings(shop) is not null then raise exception 'Settings still there'; end if;
  perform public.console_save_business_settings(shop, 0,
    '{"businessName":"Reset me","address":"Kano","phones":"080111","email":"studio@example.com","website":"https://example.com","socials":"@studio","logo":"","primary":"#124b40","accent":"#d9a126","theme":"system","receipt":{"showLogo":true,"showAddress":true,"showContacts":true,"footer":"Thank you"}}'::jsonb);
  if (public.console_business_settings(shop)->'settings'->>'businessName') <> 'Reset me' then
    raise exception 'First settings not saved from the console';
  end if;
  begin
    perform public.console_save_business_settings(shop, 0,
      '{"businessName":"Reset me","address":"Kano","phones":"080111","email":"studio@example.com","website":"https://example.com","socials":"@studio","logo":"","primary":"#124b40","accent":"#d9a126","theme":"system","receipt":{"showLogo":true,"showAddress":true,"showContacts":true,"footer":"Thank you"}}'::jsonb);
    raise exception 'Version 0 saved over existing settings';
  exception when others then
    if sqlerrm not like 'Business settings changed%' then raise; end if;
  end;
  reset role;
  -- Restore the backup: Ada is back, what was there just before is in a new backup.
  perform set_config('request.jwt.claim.sub', dev::text, true);
  set local role authenticated;
  begin
    perform public.console_restore_business(shop, (r->>'backup')::uuid, 'Reset', 'Undo');
    raise exception 'Restored with the wrong name';
  exception when others then
    if sqlerrm <> 'Type the business name exactly to restore it.' then raise; end if;
  end;
  b := public.console_restore_business(shop, (r->>'backup')::uuid, 'Reset me', 'Undo the reset');
  if (b->>'rows')::int <> (r->>'rows')::int then raise exception 'Not every record came back: % %', b, r; end if;
  if not exists (select 1 from jsonb_array_elements(public.console_business_backups(shop)) x where x->>'kind' = 'restore') then
    raise exception 'No backup before the restore';
  end if;
  reset role;
  if not exists (select 1 from public.customers where shop_id = shop and id = c and name = 'Ada') then
    raise exception 'Customer not restored';
  end if;
  if exists (select 1 from public.business_settings where shop_id = shop) then
    raise exception 'Settings saved after the reset survived the restore';
  end if;
  if (select count(*) from public.business_operations_records where shop_id = shop and collection = 'moneyAccounts') <> 2 then
    raise exception 'Accounts doubled or lost by the restore';
  end if;
  -- Staff can't read backups.
  perform set_config('request.jwt.claim.sub', owner::text, true);
  set local role authenticated;
  begin
    perform count(*) from private.business_backup_rows;
    raise exception 'A business user read the backups';
  exception when insufficient_privilege then null;
  end;
  reset role;
  raise notice 'Console reset business passed';
end $test$;
rollback;
