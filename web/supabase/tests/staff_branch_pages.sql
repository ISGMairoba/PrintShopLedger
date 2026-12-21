begin;
do $test$
declare owner uuid := gen_random_uuid(); staff uuid := gen_random_uuid(); shop uuid;
begin
  perform set_config('request.jwt.claim.sub',owner::text,true);
  shop := test.new_shop('Local pages');
  perform test.add_member(shop,staff,'manager');
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id,modified_by,settings)
    values(shop,owner,jsonb_build_object('branches','[{"id":"main"},{"id":"b-shop01"},{"id":"b-other1"},{"id":"b-closed","archived":true}]'::jsonb,
      'branchAccess',jsonb_build_object(staff::text,array['main','b-shop01','b-closed'])))
    on conflict(shop_id) do update set settings=excluded.settings;
  set local session_replication_role = origin;
  begin
    perform public.set_staff_branch_pages(shop,staff,'b-other1','[]');
    raise exception 'Unassigned location accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.set_staff_branch_pages(shop,staff,'b-closed','[]');
    raise exception 'Closed location accepted';
  exception when insufficient_privilege then null; end;
  perform public.set_person_page_limit(shop,staff,'["Jobs","Reports","Payments"]');
  perform public.set_branch_page_limit(shop,'b-shop01',3,'["Jobs","Reports","Expenses"]');
  perform public.set_staff_branch_pages(shop,staff,'b-shop01','["Jobs","Payments","Expenses"]');
  if public.list_page_limits(shop)->'local'->(staff::text||':b-shop01') is null then raise exception 'Missing local limit'; end if;
  perform set_config('request.jwt.claim.sub',staff::text,true);
  if cardinality(public.my_page_limits(shop)) is distinct from 3 then raise exception 'Main changed'; end if;
  perform set_config('request.headers','{"x-psl-branch":"b-shop01"}',true);
  if public.my_page_limits(shop) is distinct from array['Jobs'] then raise exception 'Expected intersection'; end if;
  begin
    perform private.assert_pages(shop,array['Reports']);
    raise exception 'Excluded action accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.set_staff_branch_pages(shop,staff,'b-shop01',null);
    raise exception 'Self edit accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner::text,true);
  perform public.set_staff_branch_pages(shop,staff,'b-shop01',null);
  perform set_config('request.jwt.claim.sub',staff::text,true);
  if cardinality(public.my_page_limits(shop)) is distinct from 2 then raise exception 'Reset lost existing limits'; end if;
end $test$;
rollback;
