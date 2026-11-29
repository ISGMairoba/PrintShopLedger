-- Enter from sheet (plans/job-sheets.md, step 3): a stage move entered from a printed job list
-- carries the time written on paper (stageAt) and the list's number (sheet). The time must be within
-- the last 7 days, not in the future, not before the job was added nor before its current stage
-- began (a minute's slack: paper times are to the minute); only the rank Business Settings allows (production.jobSheets.enterRank, Admins and above).
do $patch$
declare d text; n text;
begin
  d := pg_get_functiondef('private.apply_job_status_event_core(uuid,jsonb)'::regprocedure);
  n := regexp_replace(d,
    '(select\s+name\s+into\s+label\s+from\s+public\.shop_members\s+where\s+shop_id=p_shop\s+and\s+user_id=auth\.uid\(\);)',
    E'\\1\nif d ? ''stageAt'' or d ? ''sheet'' then\n if jsonb_typeof(d->''stageAt'') is distinct from ''string'' or (d ? ''sheet'' and (jsonb_typeof(d->''sheet'') is distinct from ''string'' or length(btrim(d->>''sheet'')) not between 1 and 40)) then raise exception ''Invalid sheet entry''; end if;\n if (d->>''stageAt'')::timestamptz > now() + interval ''5 minutes'' or (d->>''stageAt'')::timestamptz < now() - interval ''7 days'' or (d->>''stageAt'')::timestamptz < j.created_at - interval ''1 minute''\n    or (d->>''stageAt'')::timestamptz < coalesce((j.metadata->>''stageAt'')::timestamptz, j.created_at) - interval ''1 minute'' then\n  raise exception ''Check the time written on the sheet: within the last 7 days, and not before the stage before it'' using errcode=''PT409'';\n end if;\n if coalesce((select m.access_level from public.shop_members m where m.shop_id = p_shop and m.user_id = auth.uid() and not m.archived), 0)\n    < coalesce(((select s.settings from public.business_settings s where s.shop_id = p_shop)->''production''->''jobSheets''->>''enterRank'')::int, 2) then\n  raise exception ''Your role cannot enter job lists'' using errcode=''PT409'';\n end if;\nend if;');
  if n = d then raise exception 'sheet_entry: label lookup not found'; end if;
  d := n;
  n := regexp_replace(d,
    'jsonb_build_object\(''stageAt'',now\(\),''stageHeldMs'',0\)',
    'jsonb_build_object(''stageAt'',greatest(coalesce((d->>''stageAt'')::timestamptz,now()),coalesce((j.metadata->>''stageAt'')::timestamptz,j.created_at)),''stageHeldMs'',0)');
  if n = d then raise exception 'sheet_entry: stageAt not found'; end if;
  execute n;
end $patch$;
