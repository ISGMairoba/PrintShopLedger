-- Rollback-only fixture. Enter from sheet: a stage move with the time written on a printed job list
-- (stageAt) and the list's number; refused when too old, before the stage before it, or by a rank
-- below production.jobSheets.enterRank.
begin;
do $test$
declare owner uuid := gen_random_uuid(); cashier uuid := gen_random_uuid(); shop uuid; cust uuid := gen_random_uuid();
  j uuid := gen_random_uuid(); refused text; cfg jsonb; m jsonb;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, created_at)
  values (owner, 'sheet-entry-owner@example.invalid', now(), '{}', now());
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Sheet entry');
  perform test.add_member(shop, cashier, 'cashier');
  cfg := $cfg${"businessName": "Team work", "address": "", "phones": "", "email": "", "website": "", "socials": "", "logo": "", "primary": "#124b40", "accent": "#d9a126", "theme": "system", "options": {"paymentMethods": [{"label": "Cash", "kind": "Cash", "enabled": true}], "expenseCategories": ["Materials", "Other"], "jobSources": ["In shop / USB", "Other"], "stockReasons": ["Restocking", "Stock Count Correction", "Returned Stock", "Damaged Stock"], "materialUnits": ["sheet"], "jobStages": ["Added", "In Queue", "Printing", "Completed", "Collected"]}, "corrections": {"recentDays": 14}, "pageAccess": {"1": ["Point of Service", "My Sales", "Jobs", "Print Settings", "My Account"], "2": ["Dashboard", "Point of Service", "My Sales", "Jobs", "Customers", "Payments", "Users", "My Account"]}, "receipt": {"showLogo": true, "showAddress": true, "showContacts": true, "footer": "Thanks"}}$cfg$::jsonb;
  insert into public.business_settings(shop_id, modified_by, settings) values (shop, owner, cfg)
    on conflict (shop_id) do update set settings = excluded.settings;
  insert into public.customers(shop_id, id, name, created_at) values (shop, cust, 'Bola', now());
  insert into public.jobs(shop_id, id, customer_id, service, description, amount, created_at, production_status, version, metadata)
  values (shop, j, cust, 'Flyers', '1,000 flyers', 500000, now() - interval '3 days', 'In Queue', 1,
    jsonb_build_object('quantity', 1000, 'stageAt', now() - interval '2 days'));
  set local role authenticated;
  -- In Queue finished yesterday (as written): the job is at Printing since then.
  perform public.apply_job_status_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'job.status_changed', 'data',
    jsonb_build_object('id', j, 'baseVersion', 1, 'status', 'Printing', 'stageAt', now() - interval '1 day', 'sheet', 'JS-TEST',
      'modifiedBy', owner, 'modifiedByLabel', 'Owner', 'modifiedAt', now())));
  reset role;
  select metadata into m from public.jobs where id = j;
  if (m->>'stageAt')::timestamptz > now() - interval '23 hours' or (select production_status from public.jobs where id = j) <> 'Printing' then
    raise exception 'Paper time not kept: %', m; end if;
  if not exists(select 1 from public.ledger_events where shop_id = shop and payload->'data'->>'sheet' = 'JS-TEST') then
    raise exception 'Sheet number not kept'; end if;
  if m->>'lastSheet' is distinct from 'JS-TEST' then raise exception 'Job lacks its list number: %', m; end if;
  -- Before the stage before it, or more than 7 days back: refused.
  set local role authenticated;
  refused := '';
  begin
    perform public.apply_job_status_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'job.status_changed', 'data',
      jsonb_build_object('id', j, 'baseVersion', 2, 'status', 'Completed', 'stageAt', now() - interval '30 hours',
        'modifiedBy', owner, 'modifiedByLabel', 'Owner', 'modifiedAt', now())));
  exception when others then refused := sqlerrm;
  end;
  if refused not like 'Check the time written on the sheet%' then raise exception 'Out of order: %', refused; end if;
  refused := '';
  begin
    perform public.apply_job_status_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'job.status_changed', 'data',
      jsonb_build_object('id', j, 'baseVersion', 2, 'status', 'Completed', 'stageAt', now() + interval '1 hour',
        'modifiedBy', owner, 'modifiedByLabel', 'Owner', 'modifiedAt', now())));
  exception when others then refused := sqlerrm;
  end;
  if refused not like 'Check the time written on the sheet%' then raise exception 'Future: %', refused; end if;
  reset role;
  -- A cashier (below Admins, the usual rank to enter sheets): refused; a plain move still works.
  perform set_config('request.jwt.claim.sub', cashier::text, true);
  set local role authenticated;
  refused := '';
  begin
    perform public.apply_job_status_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'job.status_changed', 'data',
      jsonb_build_object('id', j, 'baseVersion', 2, 'status', 'Completed', 'stageAt', now() - interval '1 hour',
        'modifiedBy', cashier, 'modifiedByLabel', 'Cashier', 'modifiedAt', now())));
  exception when others then refused := sqlerrm;
  end;
  if refused not like 'Your role cannot enter job lists%' then raise exception 'Cashier: %', refused; end if;
  perform public.apply_job_status_event(shop, jsonb_build_object('id', gen_random_uuid(), 'kind', 'job.status_changed', 'data',
    jsonb_build_object('id', j, 'baseVersion', 2, 'status', 'Completed', 'modifiedBy', cashier, 'modifiedByLabel', 'Cashier', 'modifiedAt', now())));
  reset role;
  if (select (metadata->>'stageAt')::timestamptz from public.jobs where id = j) < now() - interval '1 minute' then raise exception 'A plain move keeps now'; end if;
end $test$;
rollback;
