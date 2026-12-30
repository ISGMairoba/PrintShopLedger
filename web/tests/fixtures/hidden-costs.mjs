// Items of every costing method, the templates that use some of them, and exactly which costs a device
// without the "see costs" permission is given to price those templates offline.
// * supabase/tests/hidden_template_costs.sql (written by scripts/make-hidden-costs-test.mjs) checks the
//   server gives exactly `templateCosts`;
// * tests/hidden-costs.test.mjs checks that every template prices the same from them.
const id = (n) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const material = (n, name, costPrice, ownCostOnly = false) => ({
  id: id(n),
  name,
  measurementUnit: 'sheet',
  available: 1000,
  requireSize: false,
  ...(costPrice === null ? {} : { costPrice }),
  ...(ownCostOnly ? { ownCostOnly: true } : {}),
});
const item = (n, description, materialId, costing, extra = {}) => ({
  id: id(n),
  description,
  materialId: materialId && id(materialId),
  price: 10000,
  costing,
  version: 1,
  private: false,
  createdAt: `2026-12-01T08:00:${String(n - 100).padStart(2, '0')}+00:00`,
  ...extra,
});
export const ledger = {
  materials: [
    material(10, 'Bulk paper', 333.3333333333),
    material(11, 'Borrowing board', null),
    material(12, 'Unknown film', null, true),
    material(13, 'Not used by a template', 87654),
  ],
  services: [
    item(100, 'Lends its cost', 11, { key: 'lender', amount: 2500, per: 3 }),
    item(101, 'Lends later, so not at all', 11, { key: 'later', amount: 87651, per: 1 }),
    item(102, 'Named in a formula', null, { key: 'plate', amount: 500000, per: 1500 }),
    item(103, 'Paper and printing', 10, { key: 'printing', amount: 700, per: 3, basis: 'own' }),
    item(104, 'Board only', 11, { key: 'board' }),
    item(105, 'Film, cost not known', 12, null),
    item(106, 'Sold by its price only', null, { key: 'binding', amount: 87652, per: 1 }),
    item(107, 'Not in any template', 13, { key: 'secret', amount: 87653, per: 1 }),
    item(108, 'Used by an archived template only', null, { key: 'old_one', amount: 87655, per: 1 }),
    item(109, 'No material', null, { key: 'ink', amount: 45, per: 1 }, { private: true }),
  ],
};
const template = (n, title, options, expense, archived = false) => ({
  id: id(n),
  version: 1,
  archived,
  name: title,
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
      clientVisible: true,
    },
    ...(options
      ? [
          {
            key: 'stockitem',
            label: 'Stock',
            kind: 'material',
            unit: '',
            default: 1,
            min: 0,
            max: 99,
            integer: true,
            clientVisible: true,
            options: [
              ...options.map((s, i) => ({ value: i + 1, label: `Option ${i + 1}`, serviceId: id(s) })),
              { value: options.length + 1, label: 'None' },
            ],
          },
        ]
      : []),
  ],
  computed: [],
  expenses: [{ key: 'expense', label: 'Expense', formula: expense, expression: null }],
  pricing: { method: 'markup', rate: 50, floor: 20, maxDiscount: 10, rounding: 1 },
});
export const templates = [
  template(1, 'Formula names', null, 'quantity * (plate + ink + binding_price)'),
  template(2, 'Options', [103, 104, 105], 'quantity * stockitem_rate'),
  template(3, 'Archived', null, 'quantity * old_one', true),
];
/** What the server gives (ids in order: items, then materials). Nothing with 8765 in it. */
export const templateCosts = [
  { id: id(100), costing: { key: 'lender', amount: 2500, per: 3 } },
  { id: id(102), costing: { key: 'plate', amount: 500000, per: 1500 } },
  { id: id(103), costing: { key: 'printing', amount: 700, per: 3, basis: 'own' } },
  { id: id(104), costing: { key: 'board' } },
  { id: id(105), costing: null },
  { id: id(109), costing: { key: 'ink', amount: 45, per: 1 } },
  { id: id(10), costPrice: 333.3333333333, ownCostOnly: false },
  { id: id(11), costPrice: null, ownCostOnly: false },
  { id: id(12), costPrice: null, ownCostOnly: true },
];
