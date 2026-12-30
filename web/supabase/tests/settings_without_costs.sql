-- Reading and saving the settings when costs are hidden: no old or other branches' templates come out, and
-- none are lost when someone who was not given them saves.
begin;
create temp table people (name text, id uuid) on commit drop;
grant select on people to authenticated;
create function pg_temp.ask(who text, branch text, q text) returns jsonb language plpgsql as $f$
declare out jsonb;
begin
  perform set_config('request.jwt.claim.sub', (select id::text from people where name = who), true);
  perform set_config('request.headers', jsonb_strip_nulls(jsonb_build_object('x-psl-branch', branch, 'x-psl-costs', '1'))::text, true);
  perform set_config('psl.branch', '', true); perform set_config('psl.price_branch', '', true); perform set_config('psl.ledger', '', true);
  set local role authenticated;
  execute 'select to_jsonb((' || q || '))' into out;
  reset role;
  return out;
exception when others then reset role; raise;
end $f$;
do $test$
declare owner uuid := gen_random_uuid(); shop uuid; got jsonb; stored jsonb; base jsonb; tpl text; row_q text; rpc_q text; v integer; other uuid := gen_random_uuid(); r text; mine uuid := gen_random_uuid();
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Hidden settings');
  insert into people values ('general_manager', owner), ('cashier', gen_random_uuid()), ('admin', gen_random_uuid()), ('manager', gen_random_uuid());
  foreach r in array array['cashier', 'admin', 'manager'] loop perform test.add_member(shop, (select id from people where name = r), r); end loop;
  tpl := '{"id":"c0000000-0000-4000-8000-00000000000%s","version":1,"archived":%s,"name":"%s","category":"","description":"","variables":[{"key":"quantity","label":"Quantity","kind":"number","unit":"","integer":true,"clientVisible":true,"default":1,"min":1,"max":10}],"computed":[],"expenses":[{"key":"e","label":"E","formula":"1","expression":{"op":"number","args":["1"]}}],"pricing":{"method":"markup","rate":50,"floor":0,"maxDiscount":0,"rounding":1}}';
  base := '{"businessName":"Hidden","address":"","phones":"","email":"","website":"","socials":"","logo":"","primary":"#112233","accent":"#112233","theme":"light",
     "receipt":{"showLogo":true,"showAddress":true,"showContacts":true,"footer":""}}'::jsonb || jsonb_build_object(
    'pricing', jsonb_build_object('enabled', true, 'auditRanks', '[3]'::jsonb, 'templates', jsonb_build_array(format(tpl, 1, 'false', 'IN USE')::jsonb, format(tpl, 2, 'true', 'OLD')::jsonb)),
    'pageAccess', '{"1":["My Account"],"2":["My Account","Business Settings"],"3":["My Account","Business Settings"]}'::jsonb, 'settingsTabs', '{"2":["Receipts","Pricing templates"],"3":["Receipts","Pricing templates"]}'::jsonb, 'settingsTabsVersion', 5,
    'branches', jsonb_build_array('{"id":"main","name":"Main"}'::jsonb,
      jsonb_build_object('id', 'b-zoo0001', 'name', 'Zoo', 'customers', 'own', 'staffRoles', jsonb_build_object((select id from people where name = 'manager'), 1)), '{"id":"b-gari001","name":"Gari"}'::jsonb),
    'branchSettings', jsonb_build_object('b-zoo0001', jsonb_build_object('pricing', jsonb_build_object('pricing', jsonb_build_object('templates', jsonb_build_array(format(tpl, 3, 'false', 'ZOO')::jsonb, format(tpl, 4, 'true', 'ZOO OLD')::jsonb)))),
      'b-gari001', jsonb_build_object('pricing', jsonb_build_object('pricing', jsonb_build_object('templates', jsonb_build_array(format(tpl, 5, 'false', 'GARI')::jsonb))))),
    'branchAccess', (select jsonb_object_agg(id, '["b-zoo0001"]'::jsonb) from people where name <> 'general_manager'));
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings) values (shop, owner, base) on conflict (shop_id) do update set settings = excluded.settings;
  insert into public.customers(id, shop_id, name, created_at, branch_id) values (other, shop, 'NOT OURS', now(), null), (mine, shop, 'OURS', now(), 'b-zoo0001');
  set local session_replication_role = origin;
  row_q := format('(select settings from public.business_settings where shop_id = %L)', shop);
  rpc_q := format('public.get_business_settings(%L)', shop);

  -- Off: the row is read as before, whole.
  if pg_temp.ask('cashier', 'b-zoo0001', row_q)::text not like '%GARI%' then raise exception 'Off, yet hidden'; end if;
  select version into v from public.business_settings where shop_id = shop;
  insert into private.hidden_costs(shop_id) values (shop);
  if (select version from public.business_settings where shop_id = shop) <> v + 1 then raise exception 'Devices would not read the settings again'; end if;

  foreach r in array array['cashier', 'admin'] loop
    if pg_temp.ask(r, 'b-zoo0001', row_q) is not null then raise exception '%: the row can still be read', r; end if;
    if pg_temp.ask(r, 'b-zoo0001', '(select count(*) from public.business_settings_history)') <> '0' then raise exception '%: old settings can be read', r; end if;
    got := pg_temp.ask(r, 'b-zoo0001', rpc_q);
    if got::text not like '%"IN USE"%' or got::text not like '%"ZOO"%' or got::text ~ 'OLD|GARI"' then raise exception '%: settings given: %', r, got; end if;
    if got#>>'{settings,businessName}' <> 'Hidden' then raise exception 'Settings lost'; end if;
  end loop;
  if pg_temp.ask('general_manager', 'main', row_q)::text not like '%GARI"%' then raise exception 'The General Manager lost the settings'; end if;
  -- A lower role at a branch counts; before a branch is chosen the settings still open, with the most hidden.
  if pg_temp.ask('manager', 'b-zoo0001', rpc_q)::text ~ 'OLD' then raise exception 'A cashier at this branch was given more'; end if;
  got := pg_temp.ask('manager', null, rpc_q);
  if jsonb_array_length(got#>'{settings,branches}') <> 3 or got::text ~ 'OLD' then raise exception 'Before choosing a branch: %', got; end if;
  -- Only what changed: the same version comes back alone.
  if pg_temp.ask('cashier', 'b-zoo0001', format('public.get_business_settings(%L, %s)', shop, v + 1)) is distinct from jsonb_build_object('version', v + 1) then raise exception 'Version check'; end if;
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  begin perform public.get_business_settings(shop); raise exception 'An outsider was answered'; exception when insufficient_privilege then null; end;

  -- What reads the branches inside a download still works: own customers, and a lower role at a branch.
  got := pg_temp.ask('cashier', 'b-zoo0001', format('public.get_ledger_changes(%L)', shop));
  if got::text like '%NOT OURS%' or got::text not like '%OURS%' then raise exception 'Own customers: %', got#>'{ledger,customers}'; end if;
  if pg_temp.ask('cashier', 'b-zoo0001', format('public.get_ledger(%L)', shop))::text like '%NOT OURS%' then raise exception 'Own customers, whole download'; end if;
  if pg_temp.ask('manager', 'b-zoo0001', 'public.list_my_shops()')::text not like '%"branchCaps": {"main": null, "b-zoo0001": 1%' and
     pg_temp.ask('manager', 'b-zoo0001', 'public.list_my_shops()')#>>'{0,branchCaps,b-zoo0001}' is distinct from '1' then raise exception 'The lower role was lost'; end if;

  -- An Admin saves the receipt footer from the copy they were given (the app drops an empty group): every template stays.
  got := pg_temp.ask('admin', 'b-zoo0001', rpc_q);
  got := pg_temp.ask('admin', 'b-zoo0001', format('public.save_business_settings(%L, %s, %L)', shop, got->'version', jsonb_set(got->'settings', '{receipt,footer}', '"Thank you"') #- '{branchSettings,b-gari001}'));
  if got::text ~ 'OLD|GARI"' then raise exception 'Saving gave the hidden templates back'; end if;
  select settings into stored from public.business_settings where shop_id = shop;
  if stored#>>'{receipt,footer}' <> 'Thank you' then raise exception 'Not saved'; end if;
  if stored->'pricing' is distinct from base->'pricing' or stored->'branchSettings' is distinct from base->'branchSettings' then raise exception 'Templates lost: %', stored->'branchSettings'; end if;
end $test$;
rollback;
