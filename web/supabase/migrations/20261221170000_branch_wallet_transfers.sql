-- Credit is moved explicitly, never spent concurrently from a shared offline pool.
-- Default off. Existing payments, settings, customer IDs and sales are unchanged.
create table private.wallet_transfers (
  shop_id uuid not null references public.shops(id) on delete cascade,
  id uuid not null, customer_id uuid not null, source_id text not null, destination_id text not null,
  source_name text not null, destination_name text not null,
  amount bigint not null check(amount between 1 and 100000000000),
  created_at timestamptz not null default now(), created_by uuid not null,
  receipt_id uuid not null default gen_random_uuid(),
  settled_at timestamptz, settled_by uuid, settlement text,
  primary key(shop_id,id), check(source_id<>destination_id)
);
create index wallet_transfers_customer on private.wallet_transfers(shop_id,customer_id,created_at);
revoke all on private.wallet_transfers from public,anon,authenticated;

create function private.guard_wallet_policy() returns trigger
language plpgsql security definer set search_path='' as $f$
declare previous text[]; updated text[];
begin
  select array_agg(x->>'id' order by x->>'id') into updated
    from jsonb_array_elements(new.settings->'branches') x where x->'walletTransfers'='true'::jsonb;
  if tg_op='UPDATE' then
    select array_agg(x->>'id' order by x->>'id') into previous
      from jsonb_array_elements(old.settings->'branches') x where x->'walletTransfers'='true'::jsonb;
  end if;
  if updated is distinct from previous and not exists(select from public.shop_members
    where shop_id=new.shop_id and user_id=auth.uid() and not archived and access_level>=4) then
    raise exception 'Only General Managers and Developers can enable branch credit transfers.' using errcode='42501';
  end if;
  return new;
end $f$;
revoke all on function private.guard_wallet_policy() from public,anon,authenticated;
create trigger guard_wallet_policy before insert or update of settings on public.business_settings
  for each row execute function private.guard_wallet_policy();

-- All writes lock the same shop as checkout and validate live balances. Retrying
-- the same request ID never posts a second pair of movements.
create function public.branch_wallet(p_shop uuid,p_customer uuid,p_action text,p_id uuid default null,
  p_source text default null,p_destination text default null,p_amount bigint default null,
  p_expected bigint default null,p_reference text default null)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare actor uuid:=auth.uid(); locations jsonb; src text; dst text; available bigint; receiving bigint;
  movement private.wallet_transfers%rowtype; today date:=(now() at time zone 'Africa/Lagos')::date;
begin
  if not exists(select from public.shop_members where shop_id=p_shop and user_id=actor
      and not archived and access_level>=4 and rank>=4) then
    raise exception 'Only General Managers and Developers can manage wallet transfers.' using errcode='42501';
  end if;
  perform private.assert_pages(p_shop,array['Customers']);
  if p_action='history' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'source',source_name,'destination',destination_name,
      'amount',amount,'createdAt',created_at,'settledAt',settled_at,'reference',settlement) order by created_at desc),'[]')
      from private.wallet_transfers where shop_id=p_shop and customer_id=p_customer);
  end if;
  if p_id is null or p_action is null or p_action not in ('transfer','settle') then raise exception 'Invalid wallet operation.'; end if;
  perform 1 from public.shops where id=p_shop for update;
  if coalesce(private.subscription_restriction(p_shop),'')<>'' then raise exception 'Business is read-only.'; end if;
  select * into movement from private.wallet_transfers where shop_id=p_shop and id=p_id;
  if p_action='settle' then
    if movement.customer_id is distinct from p_customer or movement.id is null then raise exception 'Transfer not found.'; end if;
    if coalesce(length(btrim(p_reference)),0) not between 3 and 120 then raise exception 'Enter a settlement reference.'; end if;
    if movement.settled_at is not null and movement.settlement<>btrim(p_reference) then raise exception 'Already settled.'; end if;
    update private.wallet_transfers set settled_at=now(),settled_by=actor,settlement=btrim(p_reference)
      where shop_id=p_shop and id=p_id and settled_at is null;
    return to_jsonb(p_id);
  end if;
  if movement.id is not null then
    if (movement.customer_id,movement.source_id,movement.destination_id,movement.amount,movement.created_by)
       is distinct from (p_customer,p_source,p_destination,p_amount,actor) then raise exception 'Transfer ID already used.'; end if;
    return to_jsonb(p_id);
  end if;
  if p_amount is null or p_amount not between 1 and 100000000000 or p_source=p_destination then
    raise exception 'Choose different branches and a positive amount.'; end if;
  select settings->'branches' into locations from public.business_settings where shop_id=p_shop for share;
  select max(b->>'name') filter(where b->>'id'=p_source),max(b->>'name') filter(where b->>'id'=p_destination)
    into src,dst from jsonb_array_elements(locations) b where b->'walletTransfers'='true'::jsonb
      and b->>'kind' is distinct from 'store' and b->>'customers' is distinct from 'own'
      and not coalesce((b->>'archived')::boolean,false);
  if src is null or dst is null then raise exception 'Select two enabled sales branches with shared customers.'; end if;
  perform 1 from public.customers where shop_id=p_shop and id=p_customer and not archived for update;
  if not found then raise exception 'Choose an active customer.'; end if;
  select coalesce(sum(wallet_added-wallet_used) filter(where coalesce(branch_id,'main')=p_source),0),
         coalesce(sum(wallet_added-wallet_used) filter(where coalesce(branch_id,'main')=p_destination),0)
    into available,receiving from public.payments where shop_id=p_shop and customer_id=p_customer;
  if available is distinct from p_expected or available<p_amount or receiving<0 or receiving+p_amount>100000000000 then
    raise exception 'Check wallet balances. Sync and reopen the account.' using errcode='PT409'; end if;
  insert into private.wallet_transfers(shop_id,id,customer_id,source_id,destination_id,source_name,destination_name,amount,created_by)
    values(p_shop,p_id,p_customer,p_source,p_destination,src,dst,p_amount,actor) returning * into movement;
  -- Zero tender, no revenue, no allocation and no drawer or bank movement.
  insert into public.payments(shop_id,id,customer_id,amount,method,method_label,paid_on,reference,created_at,wallet_used,wallet_added,branch_id)
    values(p_shop,p_id,p_customer,0,'Other',left('Credit to '||dst,80),today,'Wallet '||p_id,now(),p_amount,0,p_source),
          (p_shop,movement.receipt_id,p_customer,0,'Other',left('Credit from '||src,80),today,'Wallet '||p_id,now(),0,p_amount,p_destination);
  return to_jsonb(p_id);
end $f$;
revoke all on function public.branch_wallet(uuid,uuid,text,uuid,text,text,bigint,bigint,text) from public,anon;
grant execute on function public.branch_wallet(uuid,uuid,text,uuid,text,text,bigint,bigint,text) to authenticated;

-- Prevent legacy payment-correction clients from editing one leg of a transfer.
create function private.protect_wallet_leg() returns trigger
language plpgsql security definer set search_path='' as $f$
begin
  if exists(select from private.wallet_transfers where shop_id=old.shop_id
      and (id=old.id or receipt_id=old.id)) then
    raise exception 'Credit transfers cannot be edited as payments. Move the credit back instead.';
  end if;
  return new;
end $f$;
revoke all on function private.protect_wallet_leg() from public,anon,authenticated;
create trigger protect_wallet_leg before update of amount,method,method_label,wallet_added,wallet_used,
  customer_id,branch_id,reference,paid_on on public.payments for each row
  when (old.amount=0 and old.reference like 'Wallet %') execute function private.protect_wallet_leg();
