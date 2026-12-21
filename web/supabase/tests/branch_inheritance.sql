begin;
do $test$
declare owner uuid := gen_random_uuid(); manager uuid := gen_random_uuid(); shop uuid;
  cfg jsonb; resolved jsonb; current_version int;
begin
  perform set_config('request.jwt.claim.sub',owner::text,true);
  shop := test.new_shop('Organisation');
  perform test.add_member(shop,manager,'manager');
  cfg := $base${"businessName": "Team work", "address": "", "phones": "", "email": "", "website": "", "socials": "", "logo": "", "primary": "#124b40", "accent": "#d9a126", "theme": "system", "options": {"paymentMethods": [{"label": "Cash", "kind": "Cash", "enabled": true}], "expenseCategories": ["Materials", "Other"], "jobSources": ["In shop / USB", "Other"], "stockReasons": ["Restocking", "Stock Count Correction", "Returned Stock", "Damaged Stock"], "materialUnits": ["sheet"], "jobStages": ["Added", "In Queue", "Printing", "Completed", "Collected"]}, "corrections": {"recentDays": 14}, "pageAccess": {"1": ["Point of Service", "My Sales", "Jobs", "Print Settings", "My Account"], "2": ["Dashboard", "Point of Service", "My Sales", "Jobs", "Customers", "Payments", "Users", "My Account"]}, "receipt": {"showLogo": true, "showAddress": true, "showContacts": true, "footer": "Thanks"}}$base$::jsonb || '{
    "businessName":"Organisation","pricing":{"enabled":true,"templates":[],"customRank":3},
    "branches":[{"id":"main","name":"Kano","sells":"chosen"},{"id":"b-wrapup","name":"Studio"},
      {"id":"b-outlet","name":"Outlet","sells":"inherit","inheritFrom":"b-wrapup"},
      {"id":"b-second","name":"Second","inheritFrom":"b-outlet"}],
    "pageAccess":{"1":["Point of Service","My Account"],"2":["Dashboard","My Account"],"3":["Dashboard","Business Settings","My Account"]},
    "branchSettings":{
      "main":{"profile":{"businessName":"Mairoba"}},
      "b-wrapup":{"profile":{"businessName":"WrapUp","address":"Studio"}},
      "b-outlet":{"profile":{"address":"Outlet"}},
      "b-second":{"pricing":{"pricing":{"enabled":false}}}
    }
  }'::jsonb;
  insert into public.business_settings(shop_id,modified_by,settings) values(shop,owner,cfg)
    on conflict(shop_id) do update set settings=excluded.settings returning version into current_version;
  if private.branch_settings(shop,null)->>'businessName' is distinct from 'Mairoba' then
    raise exception 'Main trading name missing'; end if;
  resolved := private.branch_settings(shop,'b-second');
  if resolved->>'businessName' is distinct from 'WrapUp' or resolved->>'address' is distinct from 'Outlet'
     or resolved#>>'{pricing,enabled}' is distinct from 'false' or resolved#>'{pricing,templates}' is distinct from '[]'::jsonb or resolved#>>'{pricing,customRank}' is distinct from '3'
    then raise exception 'Branch resolution failed'; end if;
  begin
    update public.business_settings set settings=jsonb_set(cfg,'{branches,1,inheritFrom}','"b-second"') where shop_id=shop;
    raise exception 'Cycle accepted';
  exception when others then if sqlerrm <> 'Branch settings cannot form a loop.' then raise; end if; end;
  begin
    update public.business_settings set settings=jsonb_set(cfg,'{branches,1,archived}','true') where shop_id=shop;
    raise exception 'Archived parent accepted';
  exception when others then if sqlerrm <> 'Choose an open sales branch as the settings source.' then raise; end if; end;
  cfg:=jsonb_set(cfg,'{branches,1,staffRoles}',jsonb_build_object(manager::text,1));
  update public.business_settings set settings=cfg where shop_id=shop returning version into current_version;
  perform set_config('request.jwt.claim.sub',manager::text,true);
  begin
    update public.business_settings set settings=cfg #- '{branches,1,staffRoles}' where shop_id=shop;
    raise exception 'Manager removed own role restriction';
  exception when insufficient_privilege then null; end;
  begin
    update public.business_settings set settings=jsonb_set(cfg,'{branches,0,sells}','"all"') where shop_id=shop;
    raise exception 'Manager bypassed selected catalogue';
  exception when others then if sqlerrm not like 'Only a General Manager or Developer can change branch inheritance%' then raise; end if; end;
  begin
    perform public.save_business_settings(shop,current_version,jsonb_set(cfg,'{branchSettings,b-outlet,profile,address}','"Unauthorised"'));
    raise exception 'Unassigned manager edited sibling';
  exception when others then if sqlerrm <> 'You cannot change settings for an unassigned branch.' then raise; end if; end;
  -- Managers with Branches settings retain their existing all/chosen control for secondary locations.
  cfg := jsonb_set(cfg,'{branches,1,sells}','"chosen"');
  perform public.save_business_settings(shop,current_version,jsonb_set(cfg,'{branchSettings,main,profile,businessName}','"Main edited"'));
  if private.branch_settings(shop,null)->>'businessName' is distinct from 'Main edited' then
    raise exception 'Assigned manager could not update Main'; end if;
end $test$;
rollback;
