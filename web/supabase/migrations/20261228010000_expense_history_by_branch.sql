-- Audit E1 (27 Dec 2026): an expense's change history goes only where the expense goes. Before, someone
-- limited to one branch received the history of every branch's expenses (amounts, notes, who changed
-- them) although the expenses themselves were left out.
do $mig$
declare src text; out text; f text;
begin
  foreach f in array array['public.get_ledger(uuid)', 'public.get_ledger_changes(uuid,text,boolean)'] loop
    src := pg_get_functiondef(f::regprocedure);
    out := replace(src,
      $a$from public.expense_changes where shop_id=p_shop$a$,
      $b$from public.expense_changes where shop_id=p_shop
        and (keep is null or exists (select 1 from public.expenses e where e.shop_id = p_shop
          and e.id = expense_changes.expense_id and coalesce(e.branch_id,'main') = keep))$b$);
    if out = src then raise exception '% changed; review the expense history migration', f; end if;
    execute out;
  end loop;
  -- The older download, still answered by get_ledger_before_min_order.
  src := pg_get_functiondef('public.get_ledger_before_guard(uuid)'::regprocedure);
  out := replace(src,
    $a$  if not (result ? 'customers') then return result; end if;$a$,
    $b$  if result ? 'expenseHistory' then
    result := jsonb_set(result, '{expenseHistory}', (
      select coalesce(jsonb_agg(x.v order by x.n), '[]'::jsonb)
      from jsonb_array_elements(result->'expenseHistory') with ordinality x(v, n)
      where exists (select 1 from jsonb_array_elements(result->'expenses') e where e->>'id' = x.v->>'expenseId')));
  end if;
  if not (result ? 'customers') then return result; end if;$b$);
  if out = src then raise exception 'get_ledger_before_guard changed; review the expense history migration'; end if;
  execute out;
end $mig$;

-- Devices already holding the other branches' history download their copy again (once), without it.
insert into private.ledger_resets as r (shop_id, changed)
  select b.shop_id, pg_current_xact_id() from public.business_settings b
   where jsonb_typeof(b.settings->'branches') = 'array' and jsonb_array_length(b.settings->'branches') > 1
  on conflict (shop_id) do update set changed = excluded.changed where r.changed < excluded.changed;
