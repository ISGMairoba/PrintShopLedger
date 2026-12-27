import { MASK, amountsHidden, currency } from './screen-money';
import { useMessages } from './MessagesContext';
import SearchSelect from './SearchSelect';
import { Fragment, createContext, useContext, useState, type ReactNode } from 'react';
import {
  commonComparisonValue,
  comparisonColumns,
  comparisonLayout,
  comparisonText,
} from './comparison-doc.mjs';
import DocumentActions from './DocumentActions';
import type { Branding } from './useBusinessBranding';
import {
  FieldError,
  canonical,
  clientSpecs,
  computedSpecs,
  discountCeiling,
  explainFormula,
  groupRows,
  quoteTemplate,
  scenarioInputs,
  suggestQuantities,
  snapshotUnknownCosts,
  snapshotValue,
  templateDefaults,
  valueLabel,
  VARIANT_PICK,
  productName,
  variantMembers,
} from './pricing-templates.mjs';
import Icon from './Icon';
import type { Ledger, PricingTemplate, TemplateSnapshot, TemplateVariable } from './types';

/** Whether this person may see costs and the internal job & audit view. */
export const TemplateAuditContext = createContext(false);
/** The business look and the person's name, for client documents made from templates. */
export const TemplateDocumentContext = createContext<{
  business: string | Branding;
  preparedBy: string;
  /** Print Settings' scope, for printing price options. */
  scope: string;
}>({
  business: '',
  preparedBy: '',
  scope: '',
});
export const useTemplateAudit = () => useContext(TemplateAuditContext);

const naira = (value: string | number) =>
  amountsHidden()
    ? MASK
    : new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 2 }).format(
        Number(value),
      );
const number = (value: string | number) =>
  new Intl.NumberFormat('en-NG', { maximumFractionDigits: 6 }).format(Number(value));

/** Price a template line without throwing: the snapshot, or the error and the field it is about. */
export function tryTemplate(
  ledger: Ledger,
  template: PricingTemplate,
  inputs: Record<string, number | string>,
  quantity: number | string,
) {
  try {
    const q = quoteTemplate(ledger, { serviceId: template.id, templateInputs: inputs, quantity }) as {
      amount: number;
      unitPrice: number;
      templateSnapshot: TemplateSnapshot;
    };
    return { quote: q, error: '', field: '' };
  } catch (cause) {
    return {
      quote: null,
      error: cause instanceof Error ? cause.message : String(cause),
      field: cause instanceof FieldError ? (cause as FieldError & { field: string }).field : '',
    };
  }
}

function VariableField({
  variable: v,
  value,
  error,
  onChange,
}: {
  variable: TemplateVariable;
  value: number | string;
  error?: string;
  onChange: (value: number | string) => void;
}) {
  const hint = error ? (
    <small className="danger-text" role="alert">
      {error}
    </small>
  ) : v.unit && v.kind === 'number' ? (
    <small>
      {v.unit} · {number(v.min)} to {number(v.max)}
    </small>
  ) : null;
  if (v.kind === 'yesno')
    return (
      <label className="check-label">
        <input
          type="checkbox"
          checked={Number(value) === 1}
          onChange={(e) => onChange(e.target.checked ? 1 : 0)}
        />
        {v.label}
      </label>
    );
  if (v.options)
    return (
      <label>
        {v.label}
        <SearchSelect
          label={v.label}
          value={String(value)}
          onChange={(next) => onChange(Number(next))}
          options={v.options.map((o) => ({ value: String(o.value), label: o.label }))}
        />
        {hint}
      </label>
    );
  return (
    <label className={error ? 'has-error' : undefined}>
      {v.label}
      <input
        aria-label={v.label}
        aria-invalid={!!error}
        inputMode={v.integer ? 'numeric' : 'decimal'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint}
    </label>
  );
}

/** The editable variables of a template (quantity is the line's own field). */
export function TemplateInputs({
  template,
  value,
  errorField = '',
  error = '',
  onChange,
  ledger,
}: {
  template: PricingTemplate;
  value: Record<string, number | string>;
  errorField?: string;
  error?: string;
  onChange: (value: Record<string, number | string>) => void;
  /** With the ledger, items that take stock from a product with variants offer a variant pick. */
  ledger?: Ledger;
}) {
  const products = ledger
    ? template.computed.flatMap((c) =>
        c.stock && 'variantGroup' in c.stock
          ? [{ computed: c, members: variantMembers(ledger, c.stock.variantGroup) }]
          : [],
      )
    : [];
  return (
    <>
      {template.variables
        .filter((v) => v.key !== 'quantity')
        .map((v) => (
          <VariableField
            key={v.key}
            variable={v}
            value={value[v.key] ?? v.default}
            error={errorField === v.key ? error : undefined}
            onChange={(next) => onChange({ ...value, [v.key]: next })}
          />
        ))}
      {products.map(({ computed: c, members }) => {
        const key = VARIANT_PICK + c.key;
        const name = members[0] ? productName(members[0]) : c.label;
        return (
          <label key={key} className={errorField === key ? 'has-error' : undefined}>
            {name} variant
            <SearchSelect
              label={`${name} variant`}
              value={String(value[key] ?? '')}
              onChange={(next) => onChange({ ...value, [key]: next })}
              pinned={[{ value: '', label: 'Decide in production' }]}
              options={members.map((m) => ({ value: m.id, label: m.variantName ?? m.description }))}
            />
            {errorField === key ? (
              <small className="danger-text" role="alert">
                {error}
              </small>
            ) : (
              <small>
                {value[key]
                  ? 'Taken from stock at checkout.'
                  : 'Staff confirm the variant used in production.'}
              </small>
            )}
          </label>
        );
      })}
    </>
  );
}

/** Client, staff and (for permitted ranks) internal audit views. */
export function ViewSelector({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const audit = useTemplateAudit();
  const views = [
    ['client', 'Client view'],
    ['staff', 'Staff view'],
    ...(audit ? [['internal', 'Internal job & audit']] : []),
  ];
  return (
    <div className="settings-tabs template-views" role="group" aria-label="Template view">
      {views.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          className={value === key ? 'active' : 'secondary'}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** What staff need: every variable and every computed value (sheets, cards…), and stock. No costs. */
export function StaffView({
  snapshot: s,
  quantity,
}: {
  snapshot: TemplateSnapshot;
  quantity: number | string;
}) {
  const computed = computedSpecs(s.template, s.outputs);
  return (
    <section aria-label="Staff view">
      <dl className="template-specs">
        {s.template.variables.map((v) => (
          <div key={v.key}>
            <dt>
              {v.label}
              {v.clientVisible === false && <small> · not on client quote</small>}
            </dt>
            <dd>{valueLabel(v, v.key === 'quantity' ? quantity : s.inputs[v.key])}</dd>
          </div>
        ))}
      </dl>
      {computed.length > 0 && (
        <>
          <h5>Production</h5>
          <dl className="template-specs">
            {s.template.computed.map((c) => {
              const spec = computed.find((x: { label: string }) => x.label === c.label);
              return spec ? (
                <div key={c.key}>
                  <dt>
                    {c.label}
                    {c.clientVisible === true && <small> · on client quote</small>}
                  </dt>
                  <dd>{spec.value}</dd>
                </div>
              ) : null;
            })}
          </dl>
        </>
      )}
      {s.stock.length > 0 && (
        <p className="muted">
          Stock taken when the order is saved:{' '}
          {s.stock.map((m) => `${m.quantity} ${m.unit} ${m.name}`).join(', ')}
        </p>
      )}
      {s.choices?.map((c) => (
        <p className="muted" key={c.serviceId}>
          {c.name}: about {c.work} {c.unit}, from a choice of materials. Stock is taken when production
          confirms which material was used.
        </p>
      ))}
    </section>
  );
}

/** One of the three views for a priced template line. */
export function TemplateView({
  view,
  snapshot,
  quantity,
  amount,
}: {
  view: string;
  snapshot: TemplateSnapshot;
  quantity: number | string;
  amount?: number;
}) {
  const audit = useTemplateAudit();
  if (view === 'internal' && audit)
    return <TemplateAudit snapshot={snapshot} quantity={quantity} amount={amount} />;
  if (view === 'client') return <ClientSpecs snapshot={snapshot} quantity={quantity} />;
  return <StaffView snapshot={snapshot} quantity={quantity} />;
}

/** What the customer may see: the client-visible variables. Never costs. */
export function ClientSpecs({
  snapshot,
  quantity,
}: {
  snapshot: TemplateSnapshot;
  quantity: number | string;
}) {
  const specs = clientSpecs(snapshot, quantity);
  if (!specs.length) return null;
  return (
    <dl className="template-specs">
      {specs.map((s: { label: string; value: string }) => (
        <div key={s.label}>
          <dt>{s.label}</dt>
          <dd>{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The internal job & calculation report (Costora's audit view). */
export function TemplateAudit({
  snapshot: s,
  quantity,
  amount,
}: {
  snapshot: TemplateSnapshot;
  quantity: number | string;
  /** The line's price after discounts (kobo); defaults to the template price. */
  amount?: number;
}) {
  const t = s.template,
    p = t.pricing;
  const valueOf = (name: string) => snapshotValue(s, quantity, name);
  const total = amount ?? s.price.amount;
  const discount = s.price.amount - total;
  const cost = Number(s.price.cost);
  const profit = total / 100 - cost;
  const markup = cost ? (profit / cost) * 100 : null;
  const margin = total ? (profit / (total / 100)) * 100 : null;
  // Items whose cost was not known when this was priced: the profit leaves them out.
  const missing = snapshotUnknownCosts(s, quantity);
  return (
    <section className="template-audit" aria-label="Internal job and calculation report">
      <div className="row-between">
        <h4>Job & calculation report</h4>
        <span className="badge unpaid">Internal · not for clients</span>
      </div>
      <p className="muted">
        {t.name} · Template version {t.version}
      </p>
      {missing.length > 0 && (
        <p className="notice notice-warning">
          Profit is incomplete: the cost of {missing.map((m) => m.name).join(', ')} was not known when this
          was priced, so the figures below leave it out.
        </p>
      )}
      <h5>Job specifications</h5>
      <dl className="template-specs">
        {t.variables.map((v) => (
          <div key={v.key}>
            <dt>{v.label}</dt>
            <dd>
              {valueLabel(v, v.key === 'quantity' ? quantity : s.inputs[v.key])}
              {v.options ? <small> ({v.key === 'quantity' ? quantity : s.inputs[v.key]})</small> : null}
              {v.clientVisible === false && <small> · hidden from client</small>}
            </dd>
          </div>
        ))}
      </dl>
      {s.outputs.length > 0 && (
        <>
          <h5>Materials & production</h5>
          <ul className="template-lines">
            {s.outputs.map((o) => {
              const c = t.computed.find((x) => x.key === o.key);
              return (
                <li key={o.key}>
                  <span>
                    <strong>{o.label}</strong>
                    <code>{c?.formula}</code>
                    <small>
                      {c ? explainFormula(c.formula, valueOf) : ''} = {o.value}
                    </small>
                  </span>
                  <strong>
                    {number(o.value)} {o.unit}
                  </strong>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {s.stock.length > 0 && (
        <>
          <h5>Stock taken at checkout</h5>
          <ul className="template-lines">
            {s.stock.map((m) => (
              <li key={m.materialId}>
                <span>
                  <strong>{m.name}</strong>
                  <small>Taken out of stock when the order is saved. Quotations never move stock.</small>
                </span>
                <strong>
                  {number(m.quantity)} {m.unit}
                </strong>
              </li>
            ))}
          </ul>
        </>
      )}
      <h5>Expense calculations</h5>
      <ul className="template-lines">
        {s.expenses.map((e) => {
          const x = t.expenses.find((y) => y.key === e.key);
          return (
            <li key={e.key}>
              <span>
                <strong>{e.label}</strong>
                <code>{x?.formula}</code>
                <small>
                  {x ? explainFormula(x.formula, valueOf) : ''} = {e.amount}
                </small>
              </span>
              <strong>{naira(e.amount)}</strong>
            </li>
          );
        })}
      </ul>
      <h5>Price calculation</h5>
      <dl className="template-price">
        <div>
          <dt>Total expense · sum of expenses</dt>
          <dd>{naira(s.price.cost)}</dd>
        </div>
        <div>
          <dt>Profit rule</dt>
          <dd>
            {p.rate}% {p.method}
          </dd>
        </div>
        <div>
          <dt>Base price formula</dt>
          <dd>
            <code>
              {p.method === 'markup'
                ? `${s.price.cost} × (1 + ${p.rate}/100)`
                : `${s.price.cost} ÷ (1 − ${p.rate}/100)`}
            </code>
          </dd>
        </div>
        <div>
          <dt>Before rounding</dt>
          <dd>{number(s.price.raw)}</dd>
        </div>
        <div>
          <dt>Round up to</dt>
          <dd>{naira(p.rounding)}</dd>
        </div>
        <div>
          <dt>Template price</dt>
          <dd>{currency(s.price.amount)}</dd>
        </div>
        <div>
          <dt>Discount given</dt>
          <dd>{currency(discount)}</dd>
        </div>
        <div>
          <dt>Final selling price</dt>
          <dd>
            <strong>{currency(total)}</strong>
          </dd>
        </div>
        <div>
          <dt>{missing.length ? 'Price less the known expense' : 'Estimated profit · price less expense'}</dt>
          <dd>{naira(profit)}</dd>
        </div>
        <div>
          <dt>Effective markup / margin</dt>
          <dd>
            {missing.length || markup === null ? 'N/A' : markup.toFixed(2) + '%'} /{' '}
            {missing.length || margin === null ? 'N/A' : margin.toFixed(2) + '%'}
          </dd>
        </div>
        <div>
          <dt>Minimum {p.method}</dt>
          <dd>{p.floor}%</dd>
        </div>
        <div>
          <dt>Lowest price allowed</dt>
          <dd>{currency(s.price.minimum)}</dd>
        </div>
        <div>
          <dt>Most discount allowed</dt>
          <dd>{discountCeiling(p)}%</dd>
        </div>
        <div>
          <dt>Unit price · final price ÷ {number(quantity)}</dt>
          <dd>{currency(Math.round(total / Number(quantity)))} (rounded)</dd>
        </div>
      </dl>
      {s.references.length > 0 && (
        <details open>
          <summary>Costs and prices used</summary>
          <ul className="template-lines">
            {s.references.map((r) => (
              <li key={r.key}>
                <span>
                  <strong>
                    {r.name} · v{r.version}
                  </strong>
                  <small>
                    {r.kind === 'price'
                      ? `${r.key} · selling price`
                      : r.amount === undefined || r.per === undefined
                        ? `${r.key} · its material's cost`
                        : `${r.key} · ${currency(r.amount)} for ${number(r.per)} ${r.unit}${
                            r.basis === 'own' ? " + its material's cost" : ''
                          }`}
                    {r.unknown ? ' · cost not known' : ''}
                    {r.purchaseUnit ? ` (bought as ${r.purchaseUnit})` : ''}
                  </small>
                </span>
                <strong>
                  {naira(r.rate)} / {r.unit}
                </strong>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** A saved template line (order details, quotations): what staff need, and the calculation if allowed. */
export function TemplateSummary({
  snapshot,
  quantity,
  amount,
}: {
  snapshot: TemplateSnapshot;
  quantity: number | string;
  amount?: number;
}) {
  const audit = useTemplateAudit();
  return (
    <div className="template-breakdown">
      <p className="muted">
        {snapshot.template.name} · Template version {snapshot.template.version}
      </p>
      <StaffView snapshot={snapshot} quantity={quantity} />
      {audit && (
        <details className="template-calculation">
          <summary>View calculation</summary>
          <TemplateAudit snapshot={snapshot} quantity={quantity} amount={amount} />
        </details>
      )}
    </div>
  );
}

/** The price of a template line being entered. Views and comparisons live on the Price & compare page. */
export function TemplateEstimate({
  ledger,
  template,
  inputs,
  quantity,
  amount,
  unitPrice,
  error,
}: {
  ledger: Ledger;
  template: PricingTemplate;
  inputs: Record<string, number | string>;
  quantity: string;
  /** Price after this line's discounts, when known. */
  amount?: number;
  unitPrice?: number;
  error: string;
}) {
  const priced = tryTemplate(ledger, template, inputs, quantity);
  const q = template.variables.find((v) => v.key === 'quantity');
  const problem = error || priced.error;
  return (
    <div className="template-breakdown">
      <div className="row-between">
        <span>
          <strong>{priced.quote ? currency(amount ?? priced.quote.amount) : '—'}</strong>
          {priced.quote && (
            <small>
              {' '}
              {currency(unitPrice ?? priced.quote.unitPrice)} per {q?.unit || 'item'}
            </small>
          )}
        </span>
        <small>Discount up to {discountCeiling(template.pricing)}%</small>
      </div>
      {problem && (
        <p className="danger-text" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

export type TemplateStart = {
  templateId: string;
  inputs: Record<string, number | string>;
  quantity: string;
};

/** Price & compare: try a template, see the views, compare options, then start a sale or quotation. */
export function TemplateCalculator({
  ledger,
  templates,
  onCheckout,
  onQuotation,
}: {
  ledger: Ledger;
  templates: PricingTemplate[];
  onCheckout?: (start: TemplateStart) => void;
  onQuotation?: (start: TemplateStart) => void;
}) {
  const active = templates.filter((t) => !t.archived);
  const [id, setId] = useState(active[0]?.id ?? '');
  const template = active.find((t) => t.id === id);
  const startQuantity = (t?: PricingTemplate) =>
    String(t?.variables.find((v) => v.key === 'quantity')?.default ?? 1);
  const [inputs, setInputs] = useState<Record<string, number | string>>(() =>
    template ? templateDefaults(template) : {},
  );
  const [quantity, setQuantity] = useState(() => startQuantity(template));
  const [view, setView] = useState('staff');
  if (!template)
    return (
      <div className="empty">
        <h2>No templates to price with</h2>
        <p>Ask a manager to add a pricing template.</p>
      </div>
    );
  const priced = tryTemplate(ledger, template, inputs, quantity);
  const snapshot = priced.quote?.templateSnapshot;
  const q = template.variables.find((v) => v.key === 'quantity');
  const start = { templateId: template.id, inputs, quantity };
  return (
    <section className="template-calculator" aria-label="Price and compare">
      <div className="form-grid">
        <label>
          Template
          <SearchSelect
            label="Template"
            value={template.id}
            onChange={(id) => {
              const next = active.find((t) => t.id === id);
              if (!next) return;
              setId(next.id);
              setInputs(templateDefaults(next));
              setQuantity(startQuantity(next));
            }}
            options={active.map((t) => ({
              value: t.id,
              label:
                t.category && t.category.toLowerCase() !== t.name.toLowerCase()
                  ? `${t.category} · ${t.name}`
                  : t.name,
            }))}
          />
          {template.description && <small>{template.description}</small>}
        </label>
        <label className={priced.field === 'quantity' ? 'has-error' : undefined}>
          {q?.label || 'Quantity'}
          <input
            aria-label="Quantity"
            inputMode="numeric"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
          {q?.unit && <small>{q.unit}</small>}
        </label>
        <TemplateInputs
          template={template}
          value={inputs}
          errorField={priced.field}
          error={priced.error}
          onChange={setInputs}
          ledger={ledger}
        />
      </div>
      <div className="template-breakdown">
        <div className="row-between">
          <span>
            <strong>{priced.quote ? currency(priced.quote.amount) : '—'}</strong>
            {priced.quote && (
              <small>
                {' '}
                {currency(priced.quote.unitPrice)} per {q?.unit || 'item'}
              </small>
            )}
          </span>
          <small>Discount up to {discountCeiling(template.pricing)}%</small>
        </div>
        {priced.error && !priced.field && (
          <p className="danger-text" role="alert">
            {priced.error}
          </p>
        )}
        <div className="action-row">
          {onCheckout && (
            <button type="button" disabled={!priced.quote} onClick={() => onCheckout(start)}>
              <Icon name="payments" /> Start checkout
            </button>
          )}
          {onQuotation && (
            <button
              type="button"
              className="secondary"
              disabled={!priced.quote}
              onClick={() => onQuotation(start)}
            >
              <Icon name="quote" /> Start quotation
            </button>
          )}
        </div>
        <ViewSelector value={view} onChange={setView} />
        {snapshot && <TemplateView view={view} snapshot={snapshot} quantity={quantity} />}
      </div>
      <h3>Compare options</h3>
      <CompareOptions
        key={template.id}
        ledger={ledger}
        template={template}
        inputs={inputs}
        quantity={quantity}
        onUse={(next, nextQuantity) => {
          setInputs(next);
          setQuantity(nextQuantity);
        }}
      />
    </section>
  );
}

type OptionSet = { key: string; values: string };
type Scenario = {
  inputs: Record<string, number>;
  amount?: number;
  unit?: number;
  outputs?: TemplateSnapshot['outputs'];
  error?: string;
};

/** Costora's comparison: several quantities and option sets, each combination priced separately. */
export function CompareOptions({
  ledger,
  template,
  inputs,
  quantity,
  onUse,
}: {
  ledger: Ledger;
  template: PricingTemplate;
  inputs: Record<string, number | string>;
  quantity: string;
  onUse: (inputs: Record<string, number | string>, quantity: string) => void;
}) {
  const choices = template.variables.filter((v) => v.key !== 'quantity');
  // Suggested quantities follow the quantity being priced (and the price tiers of the materials it
  // uses) until someone types their own list.
  const suggested = () => {
    const base = Object.fromEntries(choices.map((v) => [v.key, inputs[v.key] ?? v.default]));
    const priced = tryTemplate(ledger, template, base, quantity);
    const used = (priced.quote?.templateSnapshot.references ?? [])
      .map((r) => ledger.services.find((s) => s.id === r.serviceId))
      .filter((s): s is NonNullable<typeof s> => !!s);
    const qv = template.variables.find((v) => v.key === 'quantity');
    return suggestQuantities(Number(quantity) || 1, qv, used).join(', ');
  };
  const [ownQuantities, setOwnQuantities] = useState<string | null>(null);
  const quantities = ownQuantities ?? suggested();
  const setQuantities = setOwnQuantities;
  const [sets, setSets] = useState<OptionSet[]>([]);
  const [groupBy, setGroupBy] = useState('quantity');
  const [rows, setRows] = useState<Scenario[]>([]);
  const [error, setError] = useState('');
  const available = choices.filter((v) => !sets.some((s) => s.key === v.key));
  const vary = () => {
    const out: Record<string, string[]> = { quantity: quantities.split(',') };
    for (const s of sets) out[s.key] = s.values.split(',');
    return out;
  };
  function run() {
    try {
      const base = Object.fromEntries(choices.map((v) => [v.key, Number(inputs[v.key] ?? v.default)]));
      const combos = scenarioInputs(template, { ...base, quantity: Number(quantity) || 1 }, vary()) as Record<
        string,
        number
      >[];
      setRows(
        combos.map((combo) => {
          const { quantity: qty, ...rest } = combo;
          const priced = tryTemplate(ledger, template, rest, qty);
          return priced.quote
            ? {
                inputs: combo,
                amount: priced.quote.amount,
                unit: priced.quote.unitPrice,
                outputs: priced.quote.templateSnapshot.outputs,
              }
            : { inputs: combo, error: priced.error };
        }),
      );
      setError('');
    } catch (cause) {
      setRows([]);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }
  const varied = [
    template.variables.find((v) => v.key === 'quantity')!,
    ...sets.map((s) => choices.find((v) => v.key === s.key)!),
  ];
  const grouping = varied.find((v) => v.key === groupBy);
  const groups = groupRows(rows, grouping ? (r: Scenario) => String(r.inputs[grouping.key]) : undefined) as {
    key: string;
    rows: Scenario[];
  }[];
  const headings = !!grouping && groups.some((g) => g.rows.length > 1);
  const doc = useContext(TemplateDocumentContext);
  const messages = useMessages();
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [notice, setNotice] = useState('');
  const [commonMode, setCommonMode] = useState<'repeat' | 'above' | 'omit'>('repeat');
  const [hiddenColumns, setHiddenColumns] = useState<string[]>([]);
  const columns = comparisonColumns(template);
  const selected = columns.filter((column) => !hiddenColumns.includes(column.id)).map((column) => column.id);
  const hasErrors = rows.some((row) => row.error);
  /** The options in the order shown on screen (grouped when grouping is on). */
  const ordered = () =>
    groups.flatMap((g) => g.rows) as { inputs: Record<string, number>; amount: number; unit: number }[];
  // Groups as on screen, when the grouping detail is one the client may see.
  const docGroup = headings && grouping && grouping.clientVisible !== false ? { groupBy: grouping.key } : {};
  const details = () => ({
    customerName: customerName.trim(),
    customerPhone: customerPhone.trim(),
    preparedBy: doc.preparedBy,
    columns: selected,
    commonMode,
    ...docGroup,
  });
  const layout = hasErrors ? null : comparisonLayout(template, ordered(), details());
  const commonColumns = new Set(
    commonMode === 'above' && !hasErrors
      ? columns.filter((column) => commonComparisonValue(column, rows)).map((column) => column.id)
      : [],
  );
  const commonClass = (id: string) => (commonColumns.has(id) ? 'compare-column-common' : undefined);
  const hasSharedContent = !!layout && (layout.common.length > 0 || layout.varying.length > 0);
  /** The options as chat text, matching the PDF. */
  const chatText = () => comparisonText(template, ordered(), doc.business, details());
  const businessName = typeof doc.business === 'string' ? doc.business : doc.business.businessName;
  return (
    <div className="template-compare">
      <p className="muted">
        Every value is combined with every value in the other sets (at most 100). These are alternatives, not
        items added together.
      </p>
      <label>
        Quantities
        <input aria-label="Quantities" value={quantities} onChange={(e) => setQuantities(e.target.value)} />
        <small>
          Separate values with commas.{' '}
          {ownQuantities !== null && (
            <button type="button" className="text-button" onClick={() => setOwnQuantities(null)}>
              Use suggested quantities
            </button>
          )}
        </small>
      </label>
      {sets.map((set, index) => {
        const v = choices.find((x) => x.key === set.key)!;
        const options =
          v.options ??
          (v.kind === 'yesno'
            ? [
                { value: 0, label: 'No' },
                { value: 1, label: 'Yes' },
              ]
            : null);
        const chosen = set.values
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
        const update = (values: string) => setSets(sets.map((s, i) => (i === index ? { ...s, values } : s)));
        return (
          <fieldset key={set.key} className="template-option-set">
            <legend>
              Option set {index + 1}: {v.label}{' '}
              <button
                type="button"
                className="text-button danger-text"
                onClick={() => setSets(sets.filter((_, i) => i !== index))}
              >
                <Icon name="close" /> Remove
              </button>
            </legend>
            {options ? (
              options.map((o) => (
                <label className="check-label" key={o.value}>
                  <input
                    type="checkbox"
                    checked={chosen.some((c) => Number(c) === o.value)}
                    onChange={(e) =>
                      update(
                        (e.target.checked
                          ? [...chosen, String(o.value)]
                          : chosen.filter((c) => Number(c) !== o.value)
                        ).join(', '),
                      )
                    }
                  />
                  {o.label}
                </label>
              ))
            ) : (
              <label>
                {v.label} values
                <input
                  aria-label={`${v.label} values`}
                  value={set.values}
                  onChange={(e) => update(e.target.value)}
                />
                <small>Separate values with commas{v.unit ? ` · ${v.unit}` : ''}</small>
              </label>
            )}
          </fieldset>
        );
      })}
      <div className="material-actions">
        {available.length > 0 && (
          <select
            aria-label="Add an option set"
            value=""
            onChange={(e) => {
              const v = choices.find((x) => x.key === e.target.value);
              if (v) setSets([...sets, { key: v.key, values: String(inputs[v.key] ?? v.default) }]);
            }}
          >
            <option value="">Add an option set…</option>
            {available.map((v) => (
              <option key={v.key} value={v.key}>
                {v.label}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="secondary" onClick={run}>
          <Icon name="calculator" /> Compare prices
        </button>
      </div>
      {error && (
        <p className="danger-text" role="alert">
          {error}
        </p>
      )}
      {rows.length > 0 && (
        <>
          <div className="material-actions">
            <label>
              Group by
              <select
                aria-label="Group by"
                value={grouping?.key ?? 'none'}
                onChange={(e) => setGroupBy(e.target.value)}
              >
                <option value="none">No grouping</option>
                {varied.map((v) => (
                  <option key={v.key} value={v.key}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="template-option-set">
            <legend>Send to the client</legend>
            <div className="form-grid">
              <label>
                Customer name (optional)
                <input
                  aria-label="Customer name for the comparison"
                  data-customer-private
                  value={customerName}
                  maxLength={160}
                  onChange={(e) => setCustomerName(e.target.value)}
                />
              </label>
              <label>
                Phone (optional)
                <input
                  aria-label="Phone for the comparison"
                  data-customer-private
                  value={customerPhone}
                  maxLength={40}
                  inputMode="tel"
                  onChange={(e) => setCustomerPhone(e.target.value)}
                />
              </label>
            </div>
            <details className="compare-share-options">
              <summary>Choose what to share</summary>
              <label>
                Common details
                <select
                  aria-label="Common details"
                  value={commonMode}
                  onChange={(e) => {
                    const mode = e.target.value;
                    if (mode === 'repeat' || mode === 'above' || mode === 'omit') setCommonMode(mode);
                  }}
                >
                  <option value="repeat">Repeat under each option</option>
                  <option value="above">List once above the options</option>
                  <option value="omit">Omit common details</option>
                </select>
              </label>
              <fieldset className="template-option-set">
                <legend>Columns to share</legend>
                {columns.map((column) => (
                  <label
                    className={
                      commonColumns.has(column.id) ? 'check-label compare-column-common' : 'check-label'
                    }
                    key={column.id}
                  >
                    <input
                      type="checkbox"
                      checked={!hiddenColumns.includes(column.id)}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setHiddenColumns((current) =>
                          checked ? current.filter((id) => id !== column.id) : [...current, column.id],
                        );
                      }}
                    />
                    {column.label}
                  </label>
                ))}
              </fieldset>
            </details>
            {hasErrors ? (
              <p className="danger-text">Fix the options that cannot be priced before sending.</p>
            ) : !hasSharedContent ? (
              <p role="status">Select at least one detail or price to share.</p>
            ) : (
              <DocumentActions
                scope={doc.scope}
                business={doc.business}
                title={`${template.name} options`}
                fileName={`${template.name.replace(/[^\w-]+/g, '-')}-options`}
                pdf={(pdfs, size, business) =>
                  pdfs.createComparisonPdf(template, ordered(), business, details(), size)
                }
                picture={(pdfs, size) =>
                  pdfs.createComparisonImage(template, ordered(), doc.business, details(), size)
                }
                message={{
                  text: messages.text('options', {
                    template: template.name,
                    count: ordered().length,
                    business: businessName,
                  }),
                  phone: customerPhone.trim() || undefined,
                  mode: messages.mode('options'),
                }}
                text={chatText}
                onNotice={(note) => setNotice(note)}
              />
            )}
            {notice && (
              <p className="muted" role="status">
                {notice}
              </p>
            )}
            {hasSharedContent && (
              <details className="compare-chat-text">
                <summary>See the text</summary>
                <textarea
                  aria-label="Comparison text for chat"
                  readOnly
                  rows={10}
                  value={chatText()}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <small>Clients who will not open a PDF can read this straight in the chat.</small>
              </details>
            )}
          </fieldset>
          <div className="table-wrap">
            <table aria-label="Compared options">
              <thead>
                <tr>
                  {varied.map((v) => (
                    <th key={v.key} className={commonClass(`input:${v.key}`)}>
                      {v.label}
                    </th>
                  ))}
                  <th className="numeric">Total price</th>
                  <th className="numeric">Unit price</th>
                  <th aria-label="Action" />
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <Fragment key={g.key}>
                    {headings && grouping && (
                      <tr>
                        <td colSpan={varied.length + 3}>
                          <strong>
                            {grouping.label}: {valueLabel(grouping, g.key)}
                          </strong>{' '}
                          <small>
                            {g.rows.length} option{g.rows.length === 1 ? '' : 's'}
                          </small>
                        </td>
                      </tr>
                    )}
                    {g.rows.map((r) => (
                      <tr key={JSON.stringify(r.inputs)}>
                        {varied.map((v) => (
                          <td key={v.key} className={commonClass(`input:${v.key}`)}>
                            {valueLabel(v, r.inputs[v.key])}
                          </td>
                        ))}
                        <td className="numeric">
                          {r.error ? <span className="danger-text">{r.error}</span> : currency(r.amount!)}
                        </td>
                        <td className="numeric">{r.unit === undefined ? '—' : currency(r.unit)}</td>
                        <td>
                          {!r.error && (
                            <button
                              type="button"
                              className="text-button"
                              onClick={() => {
                                const { quantity: qty, ...rest } = r.inputs;
                                onUse({ ...inputs, ...rest }, canonical(qty));
                              }}
                            >
                              <Icon name="next" /> Use option
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="template-section">
      <h4>{title}</h4>
      {children}
    </section>
  );
}
