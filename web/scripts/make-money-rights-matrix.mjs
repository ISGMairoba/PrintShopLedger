// Writes supabase/tests/money_rights_matrix.sql: every combination of permission settings, rank and
// branch access, with the app's answer (src/money-rights.mjs), for the server to agree with.
//   node scripts/make-money-rights-matrix.mjs
import { writeFileSync } from 'node:fs';
import { moneyRights } from '../src/money-rights.mjs';

const ZOO = 'b-zoo0001';
const pricings = [
  {},
  { auditRanks: [2, 3] },
  { auditRanks: [] },
  { auditRanks: [1, 3] },
  { auditRanks: [3], costEditRanks: [2, 3], priceEditRanks: [3], profitRanks: [1, 2] },
  { auditRanks: [2, 3], costEditRanks: [], priceEditRanks: [], profitRanks: [] },
];
const overrides = [
  null,
  { auditRanks: [3] },
  { auditRanks: [1, 2, 3], profitRanks: [3] },
  { priceEditRanks: [] },
];
const roles = { 1: 'cashier', 2: 'admin', 3: 'manager', 4: 'general_manager' };
const cases = [];
for (const pricing of pricings)
  for (const own of overrides)
    for (const rank of [1, 2, 3, 4])
      for (const [branch, access] of [
        ['main', ['main']],
        [ZOO, [ZOO]],
        ['main', ['*']],
        [ZOO, ['*']],
      ]) {
        const settings = {
          pricing: { enabled: true, templates: [], ...pricing },
          branches: [
            { id: 'main', name: 'Main' },
            { id: ZOO, name: 'Zoo' },
          ],
          ...(own ? { branchSettings: { [ZOO]: { pricing: { pricing: own } } } } : {}),
        };
        cases.push([
          settings,
          roles[rank],
          branch,
          access,
          moneyRights(settings, { rank, branch, everyBranch: access[0] === '*' }),
        ]);
      }
writeFileSync(
  new URL('../supabase/tests/money_rights_matrix.sql', import.meta.url),
  `-- Written by scripts/make-money-rights-matrix.mjs. The server's money permissions agree with the app's
-- for ${cases.length} combinations of settings, rank, branch and branch access.
begin;
do $test$
declare owner uuid := gen_random_uuid(); shop uuid; who jsonb := '{}'; r text; id uuid; c jsonb; got jsonb; n integer := 0;
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Money permissions');
  foreach r in array array['cashier', 'admin', 'manager', 'general_manager'] loop
    id := gen_random_uuid();
    perform test.add_member(shop, id, r);
    who := who || jsonb_build_object(r, id);
  end loop;
  set local session_replication_role = replica;
  for c in select * from jsonb_array_elements($cases$[
${cases.map((c) => JSON.stringify(c)).join(',\n')}
]$cases$) loop
    n := n + 1;
    insert into public.business_settings(shop_id, modified_by, settings)
      values (shop, owner, (c->0) || jsonb_build_object('branchAccess', jsonb_build_object(who->>(c->>1), c->3)))
      on conflict (shop_id) do update set settings = excluded.settings;
    perform set_config('request.jwt.claim.sub', who->>(c->>1), true);
    perform set_config('request.headers', jsonb_build_object('x-psl-branch', c->>2)::text, true);
    perform set_config('psl.branch', '', true);
    got := private.money_rights(shop);
    if got is distinct from c->4 then raise exception 'Case %: % expected % got %', n, (c - 4)::text, c->4, got; end if;
  end loop;
  -- Someone from outside has none.
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  if private.money_rights(shop)::text like '%true%' then raise exception 'An outsider has a permission'; end if;
end $test$;
rollback;
`,
);
console.log(`${cases.length} cases`);
