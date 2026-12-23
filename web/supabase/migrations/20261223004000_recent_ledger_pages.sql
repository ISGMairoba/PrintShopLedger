-- Bound the source rows before building JSON. Existing callers keep the old
-- section response until they opt in with x-psl-page: start.
set local lock_timeout = '500ms';
create index if not exists ledger_jobs_page on public.jobs(shop_id,created_at,id);
create index if not exists ledger_payments_page on public.payments(shop_id,created_at,id);
create index if not exists ledger_checkouts_page on public.checkout_records(shop_id,created_at,id);
create index if not exists ledger_stock_history_page on public.material_stock_changes(shop_id,created_at,id);

do $patch$
declare
  body text := pg_get_functiondef('public.get_ledger_changes(uuid,text,boolean)'::regprocedure);
  spec record;
  statement text;
  paged text;
begin
  body := replace(body,'  cur xid8 :=',$decl$
  page_key text := nullif(current_setting('request.headers',true),'')::json->>'x-psl-page';
  page_ids uuid[];
  page_time timestamptz;
  page_id uuid;
  next_page text;
  cur xid8 :=$decl$);
  -- Reuse the existing authorization, row projection and branch rules. ID
  -- breaks ties, including large imports sharing one timestamp.
  for spec in select * from (values
    ('jobs','jobs','j.'),('payments','payments','p.'),
    ('checkouts','checkout_records',''),('materialHistory','material_stock_changes','')
  ) as sections(field,relation,qualifier) loop
    statement := substring(body from ('v_' || spec.field || ' := [(]select [^;]+;'));
    if statement is null then raise exception 'Missing projection %',spec.field; end if;
    paged := replace(statement, 'where '||spec.qualifier||'shop_id=p_shop',
      'where '||spec.qualifier||'id = any(page_ids) and '||spec.qualifier||'shop_id=p_shop');
    if paged = statement then raise exception 'Missing page filter %',spec.field; end if;
    body := replace(body,statement,format($page$
    if page_key is not null and part = %L then
      if page_key <> 'start' then
        page_time := split_part(page_key,',',1)::timestamptz;
        page_id := split_part(page_key,',',2)::uuid;
      end if;
      select (array_agg(t.id order by t.created_at desc,t.id desc))[1:512],
             case when count(*)>512 then
               (array_agg(t.created_at order by t.created_at desc,t.id desc))[512]::text || ',' ||
               (array_agg(t.id order by t.created_at desc,t.id desc))[512]::text end
        into page_ids,next_page
        from (select id,created_at from public.%I
              where shop_id=p_shop and (keep is null or coalesce(branch_id,'main')=keep)
                and (created_at,id)<(coalesce(page_time,'infinity'::timestamptz),page_id)
              order by created_at desc,id desc limit 513) t;
      %s
      perform set_config('psl.ledger', prev, true);
      return jsonb_build_object('cursor',cur::text,'part',part,'page',page_key,'next',next_page,
        'ledger',jsonb_build_object(part,v_%s));
    else
      %s
    end if;
$page$,spec.field,spec.relation,paged,spec.field,statement));
  end loop;
  if strpos(body,'page_key text')=0 then raise exception 'Missing declaration'; end if;
  execute body;
end $patch$;
