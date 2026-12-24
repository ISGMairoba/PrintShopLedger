-- A personal limit for one location can only narrow all existing limits.
create table private.staff_branch_pages (
  shop_id uuid references public.shops(id) on delete cascade,
  user_id uuid not null,
  branch_id text not null,
  pages text[] not null,
  set_by uuid not null,
  set_at timestamptz not null default now(),
  primary key(shop_id,user_id,branch_id)
);
revoke all on private.staff_branch_pages from public,anon,authenticated;

create or replace function public.set_staff_branch_pages(p_shop uuid,p_user uuid,p_branch text,p_pages jsonb)
returns void language plpgsql security definer set search_path='' as $f$
declare assigned text[];
begin
  if not exists(select from public.shop_members where shop_id=p_shop and user_id=auth.uid()
      and not archived and access_level>=4 and rank>=4)
    or not exists(select from public.shop_members where shop_id=p_shop and user_id=p_user
      and not archived and rank between 1 and 3) then
    raise exception 'Only General Managers and Developers can set local staff pages for Cashiers, Admins and Managers.' using errcode='42501';
  end if;
  assigned := private.member_branches(p_shop,p_user);
  if p_branch is null or not ('*'=any(assigned) or p_branch=any(assigned))
     or not exists(select from public.business_settings s, jsonb_array_elements(s.settings->'branches') b
        where s.shop_id=p_shop and b->>'id'=p_branch and not coalesce((b->>'archived')::boolean,false)) then
    raise exception 'Choose an open branch assigned to this person.' using errcode='42501';
  end if;
  if p_pages is null or p_pages='null'::jsonb then
    delete from private.staff_branch_pages where shop_id=p_shop and user_id=p_user and branch_id=p_branch;
  else
    insert into private.staff_branch_pages(shop_id,user_id,branch_id,pages,set_by)
      values(p_shop,p_user,p_branch,private.valid_page_list(p_pages),auth.uid())
    on conflict(shop_id,user_id,branch_id) do update set pages=excluded.pages,set_by=excluded.set_by,set_at=now();
  end if;
end $f$;
revoke all on function public.set_staff_branch_pages(uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.set_staff_branch_pages(uuid,uuid,text,jsonb) to authenticated;

-- Both menu synchronisation and private.assert_pages use this function.
create or replace function public.my_page_limits(p_shop uuid) returns text[]
language plpgsql stable security definer set search_path='' as $f$
declare mine integer; here text; result text[]; restriction text[];
begin
  select rank into mine from public.shop_members where shop_id=p_shop and user_id=auth.uid() and not archived and access_level>0;
  if not found then raise exception 'Business access denied' using errcode='42501'; end if;
  here := coalesce(private.request_branch(p_shop),'main');
  for restriction in
    select pages from private.page_limits where shop_id=p_shop and
      (user_id=auth.uid() or (user_id is null and branch_id=here and rank=mine))
    union all
    select pages from private.staff_branch_pages where shop_id=p_shop and user_id=auth.uid() and branch_id=here and mine<=3
  loop
    if result is null then result := restriction;
    else result := array(select x from unnest(result) x where x=any(restriction)); end if;
  end loop;
  return result;
end $f$;
create or replace function public.list_page_limits(p_shop uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
begin
  if not exists (select 1 from public.shop_members where shop_id = p_shop and user_id = auth.uid() and not archived and access_level >= 3) then
    raise exception 'Only Managers and above can see page limits.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'local', case when exists(select from public.shop_members where shop_id=p_shop and user_id=auth.uid() and access_level>=4 and not archived) then
      coalesce((select jsonb_object_agg(user_id::text || ':' || branch_id, pages) from private.staff_branch_pages where shop_id=p_shop),'{}'::jsonb) else '{}'::jsonb end,
    'branches', coalesce((select jsonb_object_agg(branch_id || ':' || rank, to_jsonb(pages)) from private.page_limits where shop_id = p_shop and user_id is null), '{}'::jsonb),
    'people', coalesce((select jsonb_object_agg(user_id::text, to_jsonb(pages)) from private.page_limits where shop_id = p_shop and user_id is not null), '{}'::jsonb));
end $f$;
