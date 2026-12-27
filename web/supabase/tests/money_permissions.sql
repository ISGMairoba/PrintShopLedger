-- Money permissions: what existing businesses keep, who may change them, and older apps saving.
begin;
do $test$
declare owner uuid := gen_random_uuid(); admin uuid := gen_random_uuid(); shop uuid; s jsonb;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Money permissions');
  perform test.add_member(shop, admin, 'admin');
  set local session_replication_role = replica;
  insert into public.business_settings(shop_id, modified_by, settings) values (shop, owner,
    '{"pricing":{"enabled":true,"templates":[],"auditRanks":[2,3],"profitRanks":[3]},"branches":[{"id":"main"},{"id":"b-zoo0001"}],"branchSettings":{"b-zoo0001":{"pricing":{"pricing":{"customRank":3}}}}}')
    on conflict (shop_id) do update set settings = excluded.settings;
  set local session_replication_role = origin;
  -- Only this trigger is under test.
  create temp table t (shop_id uuid, settings jsonb) on commit drop;
  create trigger a before insert or update on t for each row execute function private.guard_money_permissions();
  insert into t select shop_id, settings from public.business_settings where shop_id = shop;

  -- An older app saves without a permission it does not know: it stays.
  update t set settings = settings #- '{pricing,profitRanks}';
  if (select settings #> '{pricing,profitRanks}' from t) is distinct from '[3]' then raise exception 'A permission was lost'; end if;

  perform set_config('request.jwt.claim.sub', admin::text, true);
  update t set settings = jsonb_set(settings, '{pricing,customRank}', '3');
  foreach s in array array['{"pricing":{"profitRanks":[2,3]}}', '{"pricing":{"auditRanks":[1,2,3]}}', '{"pricing":{"priceEditRanks":[2]}}']::jsonb[] loop
    begin
      update t set settings = jsonb_set(settings, '{pricing}', (settings->'pricing') || (s->'pricing'));
      raise exception 'An Admin changed %', s;
    exception when others then if sqlerrm not like 'Only a General Manager%' then raise; end if; end;
  end loop;
  begin
    update t set settings = jsonb_set(settings, '{branchSettings,b-zoo0001,pricing,pricing,auditRanks}', '[2]');
    raise exception 'An Admin changed a branch''s permission';
  exception when others then if sqlerrm not like 'Only a General Manager%' then raise; end if; end;

  perform set_config('request.jwt.claim.sub', owner::text, true);
  update t set settings = jsonb_set(settings, '{pricing,auditRanks}', '[3]');
  begin
    update t set settings = jsonb_set(settings, '{pricing,auditRanks}', '[3,3]');
    raise exception 'A repeated rank was saved';
  exception when others then if sqlerrm not like 'Choose who may%' then raise; end if; end;
end $test$;
rollback;
