// Writes supabase/tests/hidden_template_costs.sql from tests/fixtures/hidden-costs.mjs: the server must
// give exactly the costs that fixture lists. Run: node scripts/make-hidden-costs-test.mjs
import { writeFileSync } from 'node:fs';
import { validateTemplate } from '../src/pricing-templates.mjs';
import { ledger, templateCosts, templates } from '../tests/fixtures/hidden-costs.mjs';

const json = (value) => `$j$${JSON.stringify(value)}$j$`;
export const sql = `-- Written by scripts/make-hidden-costs-test.mjs (tests/fixtures/hidden-costs.mjs).
begin;
do $test$
declare owner uuid := gen_random_uuid(); shop uuid; got jsonb; want jsonb := ${json(templateCosts)};
begin
  perform set_config('request.jwt.claim.sub', owner::text, true);
  shop := test.new_shop('Template costs');
  set local session_replication_role = replica;
  insert into public.materials(id, shop_id, name, measurement_unit, available, cost_price, own_cost_only, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    select (m->>'id')::uuid, shop, m->>'name', m->>'measurementUnit', 1000, (m->>'costPrice')::numeric, coalesce((m->>'ownCostOnly')::boolean, false), owner, '', owner, '', gen_random_uuid()
      from jsonb_array_elements(${json(ledger.materials)}) m;
  insert into public.services(id, shop_id, description, material_id, price, costing, private, created_at, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
    select (s->>'id')::uuid, shop, s->>'description', (s->>'materialId')::uuid, 10000, nullif(s->'costing', 'null'), (s->>'private')::boolean, (s->>'createdAt')::timestamptz, owner, '', owner, '', gen_random_uuid()
      from jsonb_array_elements(${json(ledger.services)}) s;
  insert into public.business_settings(shop_id, modified_by, settings) values (shop, owner, jsonb_build_object('pricing',
      jsonb_build_object('enabled', true, 'templates', ${json(templates.map(validateTemplate))}::jsonb)))
    on conflict (shop_id) do update set settings = excluded.settings;
  got := private.template_costs(shop);
  if got is distinct from want then raise exception 'Costs given: %', got; end if;
end $test$;
rollback;
`;
if (process.argv[1] === new URL(import.meta.url).pathname)
  writeFileSync(new URL('../supabase/tests/hidden_template_costs.sql', import.meta.url), sql);
