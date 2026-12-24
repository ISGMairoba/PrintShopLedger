-- Keep the existing permission, branch and cursor logic in a single function.
-- Only opted-in full downloads are split. Never mark a fragment as a full copy.
do $patch$
declare
  body text := pg_get_functiondef('public.get_ledger_changes(uuid,text,boolean)'::regprocedure);
  review text := pg_get_functiondef('private.get_sync_conflict(uuid,uuid)'::regprocedure);
  field text;
  statement text;
  section text;
  returns text := '';
begin
  body := replace(body,'  cur xid8 :=',$decl$
  part text := case when p_since is null and p_slim then
    nullif(current_setting('request.headers',true),'')::json->>'x-psl-part' end;
  cur xid8 :=$decl$);
  foreach field in array array['services','materials','customers','jobs','payments','checkouts','drawerClosings',
    'materialHistory','expenses','expenseHistory','saleAdjustments','materialWaste','quotations','reminders'] loop
    statement := substring(body from ('v_' || field || ' := [(]select [^;]+;'));
    if statement is null then raise exception 'Missing ledger section %',field; end if;
    section := case when field in ('jobs','payments','checkouts','materialHistory') then field else 'core' end;
    body := replace(body,statement,format('if part is null or part = %L then %s end if;',section,statement));
    if section <> 'core' then
      returns := returns || format($section$
  if part = %L then
    perform set_config('psl.ledger', prev, true);
    return jsonb_build_object('cursor',cur::text,'part',part,'ledger',jsonb_build_object(part,v_%s));
  end if;
$section$,section,field);
    end if;
  end loop;
  body := replace(body,'  if br then',returns || $core$
  if part is not null and part <> 'core' then raise exception 'Unknown ledger section'; end if;
  if br then$core$);
  -- Checkout snapshots in a separate request must remain self-contained.
  body := replace(body,'if p_slim and since_xid is null then','if part is null and p_slim and since_xid is null then');
  body := replace(body,'  return jsonb_build_object(''cursor'', cur::text, ''full'',',$done$
  if part = 'core' then
    return jsonb_build_object('cursor',cur::text,'part',part,
      'ledger',result - array['jobs','payments','checkouts','materialHistory']);
  end if;
  return jsonb_build_object('cursor', cur::text, 'full',$done$);
  if strpos(body,returns)=0 or strpos(body,'result - array')=0 or strpos(review,'public.get_ledger(p_shop)')=0 then
    raise exception 'Unexpected download or review definition';
  end if;
  execute body;
  execute replace(review,'public.get_ledger(p_shop)',$summary$
    case when nullif(current_setting('request.headers',true),'')::json->>'x-psl-review'='summary'
      then null else public.get_ledger(p_shop) end$summary$);
end $patch$;
