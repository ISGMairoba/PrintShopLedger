-- Rollback-only fixture. Audit T1 (27 Dec 2026): each choice of a template has at most one "none"
-- option, and its options differ, whoever saves it: the business's templates, a branch's own, and a
-- one-time custom price. The app's validateTemplate has the same rules.
begin;
do $test$
declare u uuid := gen_random_uuid(); shop uuid; a uuid := gen_random_uuid(); t jsonb; cfg jsonb; c record; msg text; place text;
begin
  perform set_config('request.jwt.claim.sub', u::text, true);
  shop := test.new_shop('One none');
  t := jsonb_build_object('id', gen_random_uuid(), 'name', 'Cards', 'category', '', 'description', '', 'archived', false, 'version', 1,
    'variables', jsonb_build_array(
      '{"key":"quantity","label":"Quantity","kind":"number","unit":"","default":10,"min":1,"max":1000,"integer":true,"clientVisible":true}'::jsonb,
      '{"key":"lam","label":"Lamination","kind":"material","unit":"","default":1,"min":1,"max":3,"integer":true,"clientVisible":true}'::jsonb),
    'computed', '[]'::jsonb,
    'expenses', '[{"key":"cost","label":"Cost","formula":"quantity","expression":{"op":"name","args":["quantity"]}}]'::jsonb,
    'pricing', '{"method":"markup","rate":0,"floor":0,"maxDiscount":0,"rounding":1}'::jsonb);
  cfg := $cfg${"businessName": "Team work", "address": "", "phones": "", "email": "", "website": "", "socials": "", "logo": "", "primary": "#124b40", "accent": "#d9a126", "theme": "system", "options": {"paymentMethods": [{"label": "Cash", "kind": "Cash", "enabled": true}], "expenseCategories": ["Materials", "Other"], "jobSources": ["In shop / USB", "Other"], "stockReasons": ["Restocking", "Stock Count Correction", "Returned Stock", "Damaged Stock"], "materialUnits": ["sheet"], "jobStages": ["Added", "In Queue", "Printing", "Completed", "Collected"]}, "corrections": {"recentDays": 14}, "pageAccess": {"1": ["Point of Service", "My Sales", "Jobs", "Print Settings", "My Account"], "2": ["Dashboard", "Point of Service", "My Sales", "Jobs", "Customers", "Payments", "Users", "My Account"]}, "receipt": {"showLogo": true, "showAddress": true, "showContacts": true, "footer": "Thanks"}}$cfg$;
  for c in select * from (values
    ('one none', '[{"value":1,"label":"None"},{"value":2,"label":"Gloss","serviceId":"A"}]', ''),
    ('no none', '[{"value":1,"label":"Gloss","serviceId":"A"}]', ''),
    ('two none', '[{"value":1,"label":"None"},{"value":2,"label":"Nothing"}]', 'only one option can be "none"'),
    ('same value', '[{"value":1,"label":"None"},{"value":1,"label":"Gloss","serviceId":"A"}]', 'needs its own value'),
    ('same item', '[{"value":1,"label":"Gloss","serviceId":"A"},{"value":2,"label":"Gloss 2","serviceId":"A"}]', 'different item'))
    x(what, opts, want)
  loop
    foreach place in array array['business', 'branch', 'custom'] loop
      msg := '';
      begin
        if place = 'custom' then
          perform private.check_one_template(jsonb_set(t, '{variables,1,options}', replace(c.opts, '"A"', to_jsonb(a)::text)::jsonb) || '{"custom":true}');
        else
          insert into public.business_settings(shop_id, modified_by, settings) values (shop, u, cfg || jsonb_build_object(
            'branches', '[{"id":"main","name":"Main"},{"id":"b-zoo0001","name":"Zoo"}]'::jsonb,
            case when place = 'business' then 'pricing' else 'branchSettings' end,
            case when place = 'business' then jsonb_build_object('enabled', true, 'templates', jsonb_build_array(jsonb_set(t, '{variables,1,options}', replace(c.opts, '"A"', to_jsonb(a)::text)::jsonb)))
              else jsonb_build_object('b-zoo0001', jsonb_build_object('pricing', jsonb_build_object('pricing', jsonb_build_object('templates', jsonb_build_array(jsonb_set(t, '{variables,1,options}', replace(c.opts, '"A"', to_jsonb(a)::text)::jsonb)))))) end))
          on conflict (shop_id) do update set settings = excluded.settings;
        end if;
        raise exception 'SAVED';
      exception when others then msg := sqlerrm;
      end;
      if c.want = '' and msg <> 'SAVED' then raise exception '% (%) refused: %', c.what, place, msg; end if;
      if c.want <> '' and msg not like '%' || c.want || '%' then raise exception '% (%) gave: %', c.what, place, msg; end if;
    end loop;
  end loop;
end $test$;
rollback;
