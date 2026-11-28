-- Outsourcing at assignment (owner, 28 Nov): a stage (or the whole job) can be assigned to an outside
-- vendor, for all of it or part (share), with an expected cost. Kept on the assignment as
-- vendor { name, payeeId?, cost? (kobo), share? }; "Done by" starts from it when the stage is done.
do $patch$
declare d text; n text;
begin
  d := pg_get_functiondef('public.apply_team_event(uuid,jsonb)'::regprocedure);
  n := regexp_replace(d,
    '(if\s+not\s+private\.team_person\(p_shop,\s*\(s#>>''\{\}''\)::uuid\)\s+then\s+raise\s+exception\s+''Choose people on the Team'';\s*end\s+if;\s*end\s+loop;)',
    E'\\1\n    if jsonb_typeof(d->''vendor'') is not null and jsonb_typeof(d->''vendor'') <> ''null'' and (jsonb_typeof(d->''vendor'') <> ''object''\n        or length(btrim(coalesce(d->''vendor''->>''name'', ''''))) not between 1 and 120\n        or (d->''vendor'' ? ''cost'' and (jsonb_typeof(d->''vendor''->''cost'') <> ''number'' or (d->''vendor''->>''cost'')::numeric < 0\n          or (d->''vendor''->>''cost'')::numeric > 100000000000 or (d->''vendor''->>''cost'')::numeric <> trunc((d->''vendor''->>''cost'')::numeric)))\n        or (d->''vendor'' ? ''share'' and (jsonb_typeof(d->''vendor''->''share'') <> ''number'' or (d->''vendor''->>''share'')::numeric <= 0))\n        or (d->''vendor'' ? ''payeeId'' and coalesce(d->''vendor''->>''payeeId'', '''') !~ ''^[0-9a-f-]{36}$'')) then\n      raise exception ''Check the outside vendor: a name, and a cost and share of 0 or more'';\n    end if;');
  if n = d then raise exception 'assign_vendor: people check not found'; end if;
  d := n;
  n := regexp_replace(d,
    'nxt\s*:=\s*jsonb_build_object\(''id'',\s*rid,\s*''jobId'',\s*j\.id,\s*''stage'',(\s*coalesce\(d->>''stage'',\s*''''\),\s*''personIds'')',
    E'nxt := case when jsonb_typeof(d->''vendor'') = ''object'' then jsonb_build_object(''vendor'', jsonb_strip_nulls(jsonb_build_object(\n        ''name'', btrim(d->''vendor''->>''name''), ''payeeId'', d->''vendor''->''payeeId'', ''cost'', d->''vendor''->''cost'', ''share'', d->''vendor''->''share''))) else ''{}''::jsonb end\n      || jsonb_build_object(''id'', rid, ''jobId'', j.id, ''stage'',\\1');
  if n = d then raise exception 'assign_vendor: assignment record not found'; end if;
  execute n;
end $patch$;
