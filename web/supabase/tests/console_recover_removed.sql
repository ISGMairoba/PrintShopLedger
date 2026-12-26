-- Rollback-only fixture. Audit 26 Dec 2026, K2: a removed business can be brought back from its
-- removal backup, under its own id, with its records, people and plan.
begin;
do $test$
declare owner uuid := gen_random_uuid(); dev uuid := gen_random_uuid(); staff uuid := gen_random_uuid();
  shop uuid; r jsonb; backup uuid; members int; rows_before int; recovered jsonb;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, created_at)
  values (dev, 'k2-console@example.invalid', now(), '{}', now());
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Gone for now');
  perform test.add_member(shop, staff, 'cashier', 'ada');
  set local role authenticated;
  perform public.apply_customer_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'customer.created',
    'data', jsonb_build_object('id', gen_random_uuid(), 'name', 'Kept customer', 'phone', '08011112222', 'address', '',
      'creditLimit', 0, 'modifiedBy', owner, 'modifiedByLabel', 'Owner', 'modifiedAt', now())));
  reset role;
  insert into private.console_members(user_id, name, role) values (dev, 'Console', 'owner');
  insert into public.subscriptions(shop_id, status, expires_at, message) values (shop, 'active', now() + interval '30 days', 'Paid')
    on conflict (shop_id) do update set status = 'active', message = 'Paid';
  select count(*) into members from public.shop_members where shop_id = shop;

  perform set_config('request.jwt.claim.sub', dev::text, true);
  set local role authenticated;
  perform public.console_request_removal(shop, 'Gone for now', 'Owner is closing');
  reset role;
  update private.business_removals set requested_at = now() - interval '8 days' where shop_id = shop;
  set local role authenticated;
  r := public.console_remove_business(shop, 'Gone for now');
  backup := (r->>'backup')::uuid;
  rows_before := (r->>'rows')::int;

  -- Only from a removal backup, with the name typed and a reason.
  begin
    perform public.console_recover_business(backup, 'Gone', 'Owner came back');
    raise exception 'Recovered with the wrong name';
  exception when others then
    if sqlerrm <> 'Type the business name exactly to bring it back.' then raise; end if;
  end;
  recovered := public.console_recover_business(backup, 'Gone for now', 'Owner came back');

  reset role;
  if (recovered->>'shop')::uuid <> shop then raise exception 'Not back under its own id: %', recovered; end if;
  if (select name from public.shops where id = shop) <> 'Gone for now' then raise exception 'Business not back'; end if;
  if (select count(*) from public.shop_members where shop_id = shop) <> members then raise exception 'People not back'; end if;
  if not exists (select 1 from public.customers where shop_id = shop and name = 'Kept customer') then
    raise exception 'Records not back';
  end if;
  if (recovered->>'rows')::int <> rows_before then raise exception 'Rows back % of %', recovered->>'rows', rows_before; end if;
  -- It comes back suspended (as it was when removed), with no removal waiting, so the console decides.
  if (select status from public.subscriptions where shop_id = shop) <> 'suspended' then raise exception 'Plan not back as suspended'; end if;
  if exists (select 1 from private.business_removals where shop_id = shop) then raise exception 'Removal came back too'; end if;
  if (select shop_id from private.business_backups where id = backup) is distinct from shop then
    raise exception 'The backup is not linked to the business again';
  end if;

  -- A second recovery of the same backup is refused.
  set local role authenticated;
  begin
    perform public.console_recover_business(backup, 'Gone for now', 'Again');
    raise exception 'Recovered twice';
  exception when others then
    if sqlerrm not like 'This backup already brought its business back on %' then raise; end if;
  end;
end $test$;
rollback;
