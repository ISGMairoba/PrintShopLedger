-- Local authority can only narrow active staff membership. No existing row is rewritten.
create function private.branch_role_map(locations jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select coalesce(jsonb_object_agg(x->>'id', x->'staffRoles'),'{}'::jsonb)
    from jsonb_array_elements(locations) x where x ? 'staffRoles' and x->'staffRoles'<>'{}'::jsonb
$$;
revoke all on function private.branch_role_map(jsonb) from public,anon,authenticated;

create function private.guard_branch_roles() returns trigger
language plpgsql security definer set search_path='' as $$
declare prior jsonb:='{}'; roles jsonb; loc record; person record;
begin
  if tg_op='UPDATE' then
    if old.settings->'branches' is not distinct from new.settings->'branches' then return new; end if;
    prior:=private.branch_role_map(old.settings->'branches');
  end if;
  roles:=private.branch_role_map(new.settings->'branches');
  if roles=prior then return new; end if;
  if not exists(select from public.shop_members where shop_id=new.shop_id and user_id=auth.uid()
    and rank>=4 and access_level>=4 and not archived) then
    raise exception 'Only General Managers and Developers can change branch roles.' using errcode='42501';
  end if;
  for loc in select * from jsonb_each(roles) loop
    for person in select * from jsonb_each(loc.value) loop
      if prior->loc.key->person.key is not distinct from person.value then continue; end if;
      if person.value not in ('1'::jsonb,'2'::jsonb) or not exists(
        select from public.shop_members where shop_id=new.shop_id and user_id::text=person.key
         and rank between 2 and 3 and rank>(person.value::text)::int and not archived) then
        raise exception 'Choose a lower branch role for an Admin or Manager.';
      end if;
    end loop;
  end loop;
  return new;
end $$;
revoke all on function private.guard_branch_roles() from public,anon,authenticated;
create trigger guard_branch_roles before insert or update of settings on public.business_settings
  for each row execute function private.guard_branch_roles();

-- Resolve the location from the authenticated request, never from event data.
-- Branch access and request resolution themselves always use the original membership.
create function private.working_rank(business uuid, person uuid, original integer) returns integer
language plpgsql stable security definer set search_path='' as $$
declare branches jsonb; here text; cap integer;
begin
  if original not between 2 and 3 or person is distinct from auth.uid() then return original; end if;
  select settings->'branches' into branches from public.business_settings where shop_id=business;
  if not exists(select from jsonb_array_elements(branches) b where b->'staffRoles' ? person::text) then return original; end if;
  here:=coalesce(private.request_branch(business),'main');
  if not private.works_in(business,here) or
    coalesce(nullif(btrim(current_setting('request.headers',true)::json->>'x-psl-branch'),''),'main')<>here then
    raise exception 'Choose a branch assigned to you.' using errcode='42501';
  end if;
  select (b->'staffRoles'->>person::text)::integer into cap from jsonb_array_elements(branches) b where b->>'id'=here;
  return least(original,cap);
end $$;
revoke all on function private.working_rank(uuid,uuid,integer) from public,anon,authenticated;

-- Keep column order for the existing SELECT * INTO shop_members%rowtype callers.
-- Only the signed-in actor is reduced. A peer's permanent rank still protects their account.
do $view$
declare cols text;
begin
  select string_agg(case attname
    when 'rank' then 'private.working_rank(m.shop_id,m.user_id,m.rank) as rank'
    when 'role' then 'case when m.rank in (2,3) then case private.working_rank(m.shop_id,m.user_id,m.rank) when 1 then ''cashier'' when 2 then ''admin'' else m.role end else m.role end as role'
    when 'access_level' then 'least(m.access_level,private.working_rank(m.shop_id,m.user_id,m.rank)) as access_level'
    else format('m.%I',attname) end, ', ' order by attnum) into cols
  from pg_attribute where attrelid='public.shop_members'::regclass and attnum>0 and not attisdropped;
  execute 'create view private.working_members as select '||cols||' from public.shop_members m';
end $view$;
revoke all on private.working_members from public,anon,authenticated;

-- Redirect reads only in the current operational RPCs. Do not alter authentication,
-- membership writes, subscription, console, branch routing or organisation ownership.
do $patch$
declare f record; d text; patched text;
begin
 for f in select p.oid,proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname in ('public','private') and p.prokind='f' and (p.prosecdef or proname='price_template_snapshot')
 and proname in (
 'apply_expense_event','apply_job_check_event_core','apply_job_extra_materials_event_core',
 'apply_job_handover_event_core','apply_job_material_correction_core','apply_job_status_event_core',
 'apply_operations_event','apply_reviewed_operation','apply_supervised_event','apply_supervised_event_v1',
 'apply_supervised_event_v2','approve_checkout_review','assert_sync_dependencies','can_manage_users',
 'change_job_service','check_partner_sale','check_price_list','check_team_settings','correct_deposit',
 'get_sync_conflict','list_sync_conflicts','may_send_from','notice_member','price_template_snapshot',
 'refund_credit','resolve_sync_conflict','submit_deposit_request','team_for','team_person',
 'apply_checkout_event','apply_customer_called_as_event','apply_material_event','apply_quotation_event',
 'apply_reminder_event','apply_service_display_event','apply_service_event','apply_team_event',
 'approve_correction_request','authorize_staff_password_reset','clear_member_pin','customer_phone_elsewhere',
 'link_customer_by_phone','list_correction_requests','list_page_limits','list_shop_users','my_page_limits',
 'reject_correction_request','review_drawer_closing','save_business_settings','save_notice',
 'save_shop_user_internal','set_branch_list_prices','set_branch_price','set_location_minimum',
 'set_person_page_limit','submit_correction_request','withdraw_correction_request')
 and prosrc ~* 'from\s+public\.shop_members\M'
 loop
   d:=pg_get_functiondef(f.oid);
   patched:=regexp_replace(d,'(from\s+)public\.shop_members\M','\1private.working_members','gi');
   if d=patched then raise exception 'Missing membership check in %',f.proname; end if;
   execute patched;
 end loop;
end $patch$;

-- Preserve the business identity in offline sign-in caches. A reviewer also
-- needs their own branch caps before deciding whether to request a supervisor.
create or replace function public.list_my_shops() returns jsonb
language sql stable set search_path='' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'role',m.role,'rank',m.rank,
    'accessLevel',m.access_level,'userId',m.user_id,'username',m.username,'staffName',m.name,'initials',m.initials)
    || case when m.rank in (2,3) then coalesce((
      select jsonb_build_object('branchCaps',jsonb_object_agg(b->>'id',b->'staffRoles'->m.user_id::text))
      from public.business_settings cfg, jsonb_array_elements(cfg.settings->'branches') b
      where cfg.shop_id=s.id and b->'staffRoles' ? m.user_id::text having count(*)>0
    ),'{}'::jsonb) else '{}'::jsonb end order by s.created_at),'[]'::jsonb)
  from public.shops s join public.shop_members m on m.shop_id=s.id
  where m.user_id=auth.uid() and not m.archived and m.access_level>0;
$f$;

-- Working everywhere permits switching. A reduced role must not download the
-- consolidated ledger while operating in the restricted location.
do $patch$
declare d text:=pg_get_functiondef('private.branch_view(uuid)'::regprocedure);
  anchor text:=$a$if coalesce(acc ? '*', false)$a$;
begin
  if position(anchor in d)=0 then raise exception 'Unexpected branch view'; end if;
  execute replace(d,anchor,$b$if coalesce(acc ? '*', false) and exists(
      select from public.shop_members m where m.shop_id=p_shop and m.user_id=auth.uid()
        and private.working_rank(m.shop_id,m.user_id,m.rank)<m.rank) then
    keep_branch:=coalesce(private.request_branch(p_shop),'main');
    return;
  end if;
  if coalesce(acc ? '*', false)$b$);
end $patch$;
