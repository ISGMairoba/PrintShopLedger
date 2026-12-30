-- Read-only cross-business platform payment report. Never aggregate customer sales here.
create or replace function public.console_payment_ledger(p_from date, p_to date, p_query text default '', p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path to ''
as $$
declare result jsonb;
begin
  perform private.require_console();
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Choose a valid payment date range.';
  end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid page.';
  end if;
  with matched as (
    select p.*, s.name as business
    from public.subscription_payments p join public.shops s on s.id = p.shop_id
    where p.paid_on between p_from and p_to
      and (coalesce(trim(p_query),'') = '' or strpos(lower(concat_ws(' ',s.name,p.reference,
        case when p.receipt_no is not null then 'PSL-' || lpad(p.receipt_no::text, greatest(6,length(p.receipt_no::text)), '0') end,p.plan_name,p.method)), lower(trim(p_query))) > 0)
  ), page as (
    select * from matched order by paid_on desc, recorded_at desc, id desc offset p_offset limit p_limit
  )
  select jsonb_build_object(
    'count', (select count(*) from matched),
    'validCount', (select count(*) from matched where voided_at is null),
    'collected', (select coalesce(sum(amount),0) from matched where voided_at is null),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'shopId', p.shop_id, 'business', p.business, 'receiptNo', p.receipt_no,
      'amount', p.amount, 'paidOn', p.paid_on, 'method', p.method, 'reference', p.reference,
      'planName', p.plan_name, 'extendedTo', p.extended_to, 'note', p.note,
      'recordedAt', p.recorded_at, 'voidedAt', p.voided_at, 'voidReason', p.void_reason,
      'recordedBy', (select c.name from private.console_members c where c.user_id=p.recorded_by)
    ) order by p.paid_on desc,p.recorded_at desc,p.id desc) from page p),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.console_payment_ledger(date,date,text,integer,integer) from public, anon;
grant execute on function public.console_payment_ledger(date,date,text,integer,integer) to authenticated;
