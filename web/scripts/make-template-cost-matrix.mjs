// Writes supabase/tests/template_cost_matrix.sql: the app prices one template with every pair of costing
// methods, and the server must work out exactly the same prices, costs and unknown marks (a sale whose
// template differs at all is refused). Run: node scripts/make-template-cost-matrix.mjs
// tests/template-cost-matrix.test.mjs checks that the file is up to date.
import { writeFileSync } from 'node:fs';
import { emptyLedger } from '../src/domain.mjs';
import { priceTemplate, snapshotUnknownCosts, validateTemplate } from '../src/pricing-templates.mjs';

const id = (n) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** Materials by what is known of their cost: [name, own cost price, may borrow]. */
const materials = [
  ['Bulk priced', 333.3333333333, false],
  ['Costs nothing', 0, false],
  ['Not known', null, false],
  ['Borrows', null, true],
];
/** Items: [name, material (index) or null, costing]. */
export const items = [
  ['Lender', 3, { key: 'lender', amount: 2500, per: 3 }],
  ['Fixed bulk', null, { key: 'fixed_bulk', amount: 500000, per: 1500 }],
  ['Fixed zero', null, { key: 'fixed_zero', amount: 0, per: 1 }],
  ['Fixed on a material', 0, { key: 'fixed_on', amount: 900, per: 7 }],
  ['No cost', null, null],
  ...materials.flatMap(([name], i) => [
    [`${name}: material only`, i, null],
    [`${name}: material only, named`, i, { key: `only_${i}` }],
    [`${name}: material and more`, i, { key: `more_${i}`, amount: 700, per: 3, basis: 'own' }],
  ]),
].map(([name, material, costing], i) => ({ id: id(100 + i), name, material, costing }));

export function matrix() {
  const ledger = {
    ...emptyLedger(),
    materials: materials.map(([name, costPrice, borrows], i) => ({
      id: id(10 + i),
      name,
      measurementUnit: 'sheet',
      available: 100,
      requireSize: false,
      ...(costPrice === null ? {} : { costPrice }),
      ...(borrows ? {} : { ownCostOnly: true }),
    })),
    services: items.map((s, i) => ({
      id: s.id,
      description: s.name,
      materialId: s.material === null ? null : id(10 + s.material),
      price: 10000,
      costing: s.costing,
      version: 1,
      createdAt: `2026-12-01T08:00:${String(i).padStart(2, '0')}Z`,
    })),
  };
  const options = [
    ...items.map((s, i) => ({ value: i + 1, label: s.name, serviceId: s.id })),
    { value: items.length + 1, label: 'None' },
  ];
  const choice = (key) => ({ key, label: key, kind: 'material', unit: '', default: 1, options });
  const template = validateTemplate({
    id: id(1),
    version: 1,
    archived: false,
    name: 'Matrix',
    category: '',
    description: '',
    variables: [
      {
        key: 'quantity',
        label: 'Quantity',
        kind: 'number',
        unit: '',
        default: 10,
        min: 1,
        max: 100000,
        integer: true,
      },
      choice('film'),
      choice('board'),
    ],
    computed: [
      {
        key: 'sheets',
        label: 'Sheets',
        unit: 'sheet',
        formula: 'CEILING(quantity / 3, 1)',
        stock: { variable: 'film' },
      },
    ],
    expenses: [
      { key: 'films', label: 'Film', formula: 'sheets * film_rate' },
      { key: 'boards', label: 'Board', formula: 'IF(quantity > 5, quantity * board_rate, 0)' },
      { key: 'named', label: 'Named', formula: 'more_2 + only_0 / 3' },
    ],
    pricing: { method: 'markup', rate: 33.33, floor: 0, maxDiscount: 0, rounding: 0.01 },
  });
  const cases = [];
  for (const [i, film] of options.entries())
    for (const [j, board] of options.entries()) {
      const quantity = [1, 10, 1501][(i + j) % 3];
      const snapshot = priceTemplate(ledger, template, { film: film.value, board: board.value }, quantity);
      cases.push({ quantity, snapshot, unknown: snapshotUnknownCosts(snapshot, quantity).length });
    }
  return { ledger, template, cases };
}

const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
export function fixtureSql() {
  const { ledger, template, cases } = matrix();
  return `-- Rollback-only fixture, written by scripts/make-template-cost-matrix.mjs (do not edit by hand).
-- ${cases.length} pairs of choices over every costing method: the server's prices, costs, references and
-- unknown marks must be exactly the app's.
begin;
do $test$
declare u uuid := gen_random_uuid(); shop uuid; t jsonb := $j$${JSON.stringify(template)}$j$; c jsonb; fresh jsonb; n int := 0;
begin
  perform set_config('request.jwt.claim.sub', u::text, true);
  shop := test.new_shop('Cost matrix');
  set local session_replication_role = replica;
  insert into public.materials(id, shop_id, name, measurement_unit, available, created_by, created_by_label, modified_by, modified_by_label, last_event_id, cost_price, own_cost_only) values
${ledger.materials.map((m) => `    (${q(m.id)}, shop, ${q(m.name)}, 'sheet', 100, u, 'O', u, 'O', gen_random_uuid(), ${m.costPrice ?? 'null'}, ${!!m.ownCostOnly})`).join(',\n')};
  insert into public.services(id, shop_id, description, price, material_id, costing, created_at, created_by, created_by_label, modified_by, modified_by_label, last_event_id) values
${ledger.services.map((s) => `    (${q(s.id)}, shop, ${q(s.description)}, ${s.price}, ${q(s.materialId)}, ${s.costing ? q(JSON.stringify(s.costing)) : 'null'}, ${q(s.createdAt)}, u, 'O', u, 'O', gen_random_uuid())`).join(',\n')};
  set local session_replication_role = origin;
  for c in select value from jsonb_array_elements($j$[
${cases.map((c) => JSON.stringify({ q: c.quantity, inputs: c.snapshot.inputs, price: c.snapshot.price, references: c.snapshot.references, expenses: c.snapshot.expenses, stock: c.snapshot.stock.map((x) => ({ ...x, stockEventId: null })) })).join(',\n')}
  ]$j$::jsonb) loop
    fresh := private.tpl_price(shop, t, c->'inputs', (c->>'q')::numeric, null, false);
    if fresh->'price' is distinct from c->'price' or fresh->'references' is distinct from c->'references'
       or fresh->'expenses' is distinct from c->'expenses' or fresh->'stock' is distinct from c->'stock' then
      raise exception 'Inputs % at %: the server says %, the app %', c->'inputs', c->>'q', fresh - 'template' - 'inputs', c - 'inputs' - 'q';
    end if;
    n := n + 1;
  end loop;
  if n <> ${cases.length} then raise exception 'Only % cases ran', n; end if;
end $test$;
rollback;
`;
}
export const file = new URL('../supabase/tests/template_cost_matrix.sql', import.meta.url);
if (process.argv[1]?.endsWith('make-template-cost-matrix.mjs')) writeFileSync(file, fixtureSql());
