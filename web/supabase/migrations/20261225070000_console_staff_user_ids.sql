-- Console audit C-11 (issue #320): the console's staff list carries each person's sign-in id, which
-- branch access (business settings → branchAccess) is keyed by, so the console's Business settings →
-- Branches can set which branches each person works in.
do $mig$
declare src text; out text;
begin
  src := pg_get_functiondef('public.console_business(uuid)'::regprocedure);
  out := regexp_replace(src, E'''id'',\\s*m\\.id,\\s*''version''', $r$'id', m.id, 'userId', m.user_id, 'version'$r$);
  if out = src then raise exception 'console_business changed; review the staff user id migration'; end if;
  execute out;
end $mig$;
