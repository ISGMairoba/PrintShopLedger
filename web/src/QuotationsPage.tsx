import { copyPriceNote, copyQuotationLines, previousPrice } from './quotation-copy.mjs';
import { customerInfo } from './customer-privacy.mjs';
import { money } from './domain.mjs';
import { customerList, listName, listsUsed } from './price-lists.mjs';
import { PriceListPick } from './PriceListPick';
import { currency, documentCurrency, maskAmounts } from './screen-money';
import { useMessages } from './MessagesContext';
import DefaultTermsButton from './DefaultTermsButton';
import TemplateDiscountWarning from './TemplateDiscountWarning';
import CurrencyInput from './CurrencyInput';
import { phoneProblem } from './input-guard.mjs';
import { tierList } from './price-tiers.mjs';
import {
  TemplateInputs,
  TemplateEstimate,
  TemplateSummary,
  tryTemplate,
  type TemplateStart,
} from './TemplateFields';
import { serviceMaterial } from './material-choice.mjs';
import { editableInputs, templateDefaults } from './pricing-templates.mjs';
import {
  CUSTOM_PRICE,
  CustomPriceDialog,
  CustomPriceLine,
  customPriceOption,
  useCustomPrice,
} from './CustomPrice';
import type { PricingTemplate, TemplateSnapshot } from './types';
import { lineWithDescription, nextDescription } from './job-batches.mjs';
import { useId, useMemo, useState, type FormEvent } from 'react';
import Modal from './Modal';
import DialogActions from './DialogActions';
import Icon from './Icon';
import ToolbarActions from './ToolbarActions';
import ResponsiveTable from './ResponsiveTable';
import ListedCombobox from './ListedCombobox';
import SearchSelect from './SearchSelect';
import { SortHeader, useTableSort } from './TableSort';
import { useFeedback, useFeedbackMessage } from './Feedback';
import { useWords } from './Words';
import { units } from './checkout.mjs';
import {
  defaultValidUntil,
  prepareQuotation,
  priceQuotation,
  quotationRef,
  quotationState,
  quotationText,
  stateLabels,
} from './quotations.mjs';
import DocumentActions from './DocumentActions';
import {
  DiscountFields,
  discountDraft,
  discountSpec,
  noDiscount,
  type DiscountDraft,
} from './CheckoutEditor';
import type { Branding } from './useBusinessBranding';
import type { Ledger, Quotation, QuotationEvent } from './types';

type Props = {
  ledger: Ledger;
  /** Print Settings' scope, for printing a quotation. */
  scope: string;
  ready: boolean;
  busy: boolean;
  actor: { id: string; label: string };
  branding: Branding;
  discountPolicy: { maxPercent: number; canFlat: boolean };
  onSave: (event: QuotationEvent) => Promise<void>;
  onCreateOrder: (quote: Quotation) => void;
  /** Admins and above may delete any quotation; others only the ones they made. */
  canDeleteAny?: boolean;
  /** Open a new quotation with one template line (from the Pricing Templates page). */
  start?: TemplateStart | null;
};
type Line = {
  templateInputs?: Record<string, number | string>;
  templateSnapshot?: TemplateSnapshot;
  /** Custom (build a price): the line's one-time template (plans/custom-service.md). */
  customTemplate?: PricingTemplate;
  id: string;
  serviceId: string;
  description: string;
  quantity: string;
  width: string;
  height: string;
  discountDraft: DiscountDraft;
  /** A custom-price service: the price per item as typed (₦). */
  priceText?: string;
};
const typedPrice = (text: string) => {
  try {
    return text.trim() ? money(text) : Number.NaN;
  } catch {
    return Number.NaN;
  }
};
const newLine = (): Line => ({
  id: crypto.randomUUID(),
  serviceId: '',
  description: '',
  quantity: '1',
  width: '',
  height: '',
  discountDraft: noDiscount(),
});
const date = (value: string) =>
  new Date(value.length === 10 ? value + 'T12:00:00Z' : value).toLocaleDateString('en-NG', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const badge = { open: 'paid', expired: 'unpaid', converted: 'partial', archived: 'unpaid' } as const;
const customerLabel = (c: { name: string; phone: string }) => (c.phone ? `${c.name} — ${c.phone}` : c.name);

export default function QuotationsPage({
  ledger,
  scope,
  ready,
  busy,
  actor,
  branding,
  discountPolicy,
  onSave,
  onCreateOrder,
  canDeleteAny = false,
  start = null,
}: Props) {
  const messages = useMessages();
  const { w } = useWords();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('current');
  const [editor, setEditor] = useState<Quotation | 'new' | null>(start ? 'new' : null);
  // Duplicate: a new quotation filled in from another (any state).
  const [copyOf, setCopyOf] = useState<Quotation | null>(null);
  // The template line is only for the first new quotation opened from Pricing Templates.
  const [pendingStart, setPendingStart] = useState(start);
  const [viewing, setViewing] = useState<Quotation | null>(null);
  const [deleting, setDeleting] = useState<Quotation | null>(null);
  const [error, setError] = useFeedbackMessage('error');
  const notify = useFeedback();
  const sorting = useTableSort<Quotation>('date', 'desc');
  const quotes = ledger.quotations ?? [];
  const visible = sorting.sortRows(
    quotes.filter((q) => {
      const state = quotationState(q);
      if (filter === 'current' && !['open', 'expired'].includes(state)) return false;
      if (['converted', 'archived'].includes(filter) && state !== filter) return false;
      const text = `${quotationRef(q.id)} ${q.customerName} ${q.customerPhone} ${q.note} ${q.lines
        .map((l) => `${l.description} ${l.service}`)
        .join(' ')}`.toLowerCase();
      return text.includes(query.trim().toLowerCase());
    }),
    {
      ref: (q) => quotationRef(q.id),
      customer: (q) => q.customerName,
      date: (q) => Date.parse(q.modifiedAt),
      validUntil: (q) => q.validUntil,
      total: (q) => q.total,
      status: (q) => stateLabels[quotationState(q)],
    },
  );
  const open = quotes.filter((q) => quotationState(q) === 'open');
  async function setStatus(
    quote: Quotation,
    kind: 'quotation.archived' | 'quotation.restored' | 'quotation.deleted',
  ) {
    setError('');
    try {
      await onSave({
        id: crypto.randomUUID(),
        kind,
        data: {
          id: quote.id,
          baseVersion: quote.version,
          modifiedBy: actor.id,
          modifiedByLabel: actor.label,
          modifiedAt: new Date().toISOString(),
        },
      });
      setViewing(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the quotation.');
    }
  }
  const current = viewing ? (quotes.find((q) => q.id === viewing.id) ?? viewing) : null;
  return (
    <>
      <section className="stats">
        <article>
          <span>Open quotations</span>
          <strong>{open.length}</strong>
          <small>Worth {currency(open.reduce((n, q) => n + q.total, 0))}</small>
        </article>
        <article>
          <span>Expired</span>
          <strong>{quotes.filter((q) => quotationState(q) === 'expired').length}</strong>
          <small>Past their valid-until date</small>
        </article>
        <article>
          <span>Converted</span>
          <strong>{quotes.filter((q) => q.status === 'converted').length}</strong>
          <small>{w('Turned into jobs')}</small>
        </article>
      </section>
      {error && !editor && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}
      <section className="panel">
        <div className="toolbar">
          <input
            aria-label="Search quotations"
            placeholder="Search number, customer or item"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select aria-label="Quotation status" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="current">Open and expired</option>
            <option value="converted">Converted</option>
            <option value="archived">Archived</option>
            <option value="all">All quotations</option>
          </select>
          <ToolbarActions>
            <button disabled={!ready || busy} onClick={() => setEditor('new')}>
              <Icon name="add" /> New quotation
            </button>
          </ToolbarActions>
        </div>
        {!ready ? (
          <div className="empty">Loading quotations.</div>
        ) : !visible.length ? (
          <div className="empty">
            <h2>{query ? 'No matching quotations' : 'No quotations here yet'}</h2>
            <p>
              {w(
                'Price work for a customer, send them the quotation, then turn it into a job when they accept.',
              )}
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <ResponsiveTable
              columns={[
                { index: 0, label: 'Quotation', details: [1, 2] },
                { index: 3, label: 'Total' },
                { index: -1, label: 'Actions', actions: true },
              ]}
              labels={{ 1: 'Date', 2: 'Valid until' }}
            >
              <table>
                <thead>
                  <tr>
                    <SortHeader label="Quotation" column="customer" sort={sorting} />
                    <SortHeader label="Date" column="date" sort={sorting} />
                    <SortHeader label="Valid until" column="validUntil" sort={sorting} />
                    <SortHeader label="Total" column="total" sort={sorting} />
                    <SortHeader label="Status" column="status" sort={sorting} />
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((q) => {
                    const state = quotationState(q);
                    return (
                      <tr key={q.id}>
                        <td>
                          <button className="text-button job-service" onClick={() => setViewing(q)}>
                            {customerInfo(q.customerName)}
                          </button>
                          <small>
                            {quotationRef(q.id)} · {q.lines.length}{' '}
                            {q.lines.length === 1 ? w('item') : w('items')}
                          </small>
                        </td>
                        <td>
                          {date(q.modifiedAt)}
                          <small>{q.modifiedByLabel}</small>
                        </td>
                        <td>{date(q.validUntil)}</td>
                        <td>
                          <strong>{currency(q.total)}</strong>
                          {q.discountTotal > 0 && <small>After {currency(q.discountTotal)} discount</small>}
                        </td>
                        <td>
                          <span className={`badge ${badge[state]}`}>{stateLabels[state]}</span>
                        </td>
                        <td>
                          <div className="material-actions">
                            <button className="text-button" onClick={() => setViewing(q)}>
                              <Icon name="details" /> View
                            </button>
                            <button
                              className="text-button"
                              disabled={busy}
                              onClick={() => {
                                setCopyOf(q);
                                setEditor('new');
                              }}
                            >
                              <Icon name="add" /> Duplicate
                            </button>
                            {['open', 'expired'].includes(state) && (
                              <>
                                <button className="text-button" disabled={busy} onClick={() => setEditor(q)}>
                                  <Icon name="edit" /> Edit
                                </button>
                                <button
                                  className="text-button"
                                  disabled={busy}
                                  onClick={() => onCreateOrder(q)}
                                >
                                  <Icon name="next" /> {w('Create job')}
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ResponsiveTable>
          </div>
        )}
      </section>
      {current && (
        <Modal
          title={`Quotation ${quotationRef(current.id)}`}
          className="quotation-preview"
          busy={busy}
          onClose={() => setViewing(null)}
        >
          {error && (
            <div className="notice" role="alert">
              {error}
            </div>
          )}
          <QuotationSummary quote={current} />
          <DocumentActions
            scope={scope}
            business={branding}
            title={`Quotation ${quotationRef(current.id)}`}
            fileName={`Quotation-${quotationRef(current.id)}`}
            pdf={(pdfs, size, business) => pdfs.createQuotationPdf(current, business, size)}
            picture={(pdfs, size) => pdfs.createQuotationImage(current, branding, size)}
            message={{
              text: messages.text(
                'quotation',
                {
                  quotation: quotationRef(current.id),
                  total: documentCurrency(current.total),
                  valid_until: date(current.validUntil),
                },
                { id: current.customerId, name: current.customerName },
              ),
              phone: current.customerPhone,
              mode: messages.mode('quotation'),
            }}
            text={() => quotationText(current, branding)}
            onNotice={(note, tone) => (tone === 'error' ? setError(note) : notify(note, 'success'))}
          />
          <div className="material-actions">
            {['open', 'expired'].includes(quotationState(current)) && (
              <>
                <button
                  disabled={busy}
                  onClick={() => {
                    setViewing(null);
                    onCreateOrder(current);
                  }}
                >
                  <Icon name="next" /> {w('Create job')}
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    setViewing(null);
                    setEditor(current);
                  }}
                >
                  <Icon name="edit" /> Edit
                </button>
              </>
            )}
            {current.status === 'open' && (
              <button
                className="text-button danger-text"
                disabled={busy}
                onClick={() => void setStatus(current, 'quotation.archived')}
              >
                <Icon name="archive" /> Archive
              </button>
            )}
            {current.status === 'archived' && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() => void setStatus(current, 'quotation.restored')}
              >
                <Icon name="restore" /> Restore
              </button>
            )}
            {current.status !== 'converted' && (canDeleteAny || current.createdBy === actor.id) && (
              <button
                className="text-button danger-text"
                disabled={busy}
                onClick={() => setDeleting(current)}
              >
                <Icon name="close" /> Delete
              </button>
            )}
          </div>
        </Modal>
      )}
      {deleting && (
        <Modal title="Delete quotation?" busy={busy} onClose={() => setDeleting(null)}>
          <p>
            <strong>{quotationRef(deleting.id)}</strong> · {customerInfo(deleting.customerName)} ·{' '}
            {currency(deleting.total)}
          </p>
          <p>It will no longer appear anywhere in the app. This cannot be undone from the app.</p>
          <div className="material-actions">
            <button type="button" className="secondary" onClick={() => setDeleting(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="danger-button"
              disabled={busy}
              onClick={async () => {
                await setStatus(deleting, 'quotation.deleted');
                setDeleting(null);
              }}
            >
              <Icon name="close" /> Delete quotation
            </button>
          </div>
        </Modal>
      )}
      {editor && (
        <QuotationEditor
          descriptionMode={branding.jobs.descriptionMode}
          defaultTerms={branding.documents.quotationTerms}
          ledger={ledger}
          quote={editor === 'new' ? null : editor}
          copyOf={editor === 'new' ? copyOf : null}
          start={editor === 'new' && !copyOf ? pendingStart : null}
          busy={busy}
          actor={actor}
          discountPolicy={discountPolicy}
          onClose={() => {
            setEditor(null);
            setCopyOf(null);
            setPendingStart(null);
          }}
          onSave={async (event) => {
            await onSave(event);
            setEditor(null);
            setCopyOf(null);
            setPendingStart(null);
            setViewing(null);
          }}
        />
      )}
    </>
  );
}

function QuotationSummary({ quote }: { quote: Quotation }) {
  const { w } = useWords();
  const state = quotationState(quote);
  return (
    <>
      <p>
        <strong>{customerInfo(quote.customerName)}</strong>
        {quote.customerPhone && ` · ${customerInfo(quote.customerPhone)}`}
        <br />
        <small>
          Valid until {date(quote.validUntil)} ·{' '}
          <span className={`badge ${badge[state]}`}>{stateLabels[state]}</span>
          {quote.status === 'converted' &&
            ` · ${w('Turned into a job')} ${quote.convertedAt ? date(quote.convertedAt) : ''}${quote.convertedByLabel ? ` by ${quote.convertedByLabel}` : ''}`}
          {listsUsed(quote.lines).length > 0 &&
            ` · Prices: ${listsUsed(quote.lines).map(listName).join(', ')}`}
        </small>
      </p>
      <div className="table-wrap">
        <table aria-label="Quotation items" className="quotation-items">
          <thead>
            <tr>
              <th>{w('Item')}</th>
              <th className="numeric">Qty</th>
              <th className="numeric">Amount</th>
            </tr>
          </thead>
          <tbody>
            {quote.lines.map((l) => (
              <tr key={l.id}>
                <td>
                  {l.description}
                  <small>
                    {l.service} · {currency(l.unitPrice)} each
                    {l.requireSize && l.width && l.height ? ` · ${l.width} × ${l.height}` : ''}
                    {l.discountAmount > 0 ? ` · Discount -${currency(l.discountAmount)}` : ''}
                  </small>
                  {l.templateSnapshot && (
                    <TemplateSummary snapshot={l.templateSnapshot} quantity={l.quantity} amount={l.amount} />
                  )}
                </td>
                <td className="numeric">{l.quantity}</td>
                <td className="numeric">{currency(l.amount)}</td>
              </tr>
            ))}
            {quote.discountTotal > 0 && (
              <tr>
                <td colSpan={2}>Subtotal · Discount</td>
                <td className="numeric">
                  {currency(quote.subtotal)} · -{currency(quote.discountTotal)}
                </td>
              </tr>
            )}
            <tr className="report-total">
              <td colSpan={2}>Total</td>
              <td className="numeric">{currency(quote.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {quote.note && <p className="muted">Note: {quote.note}</p>}
    </>
  );
}

export type OrderQuoteDraft = {
  lines: Line[];
  customerId: string;
  customerName: string;
  customerPhone: string;
  orderDiscount: DiscountDraft;
  priceList: string;
};

export function QuotationEditor({
  order,
  defaultTerms,
  ledger,
  descriptionMode,
  quote,
  copyOf = null,
  busy,
  actor,
  discountPolicy,
  onClose,
  onSave,
  start,
}: {
  ledger: Ledger;
  descriptionMode: string;
  defaultTerms: string;
  order?: OrderQuoteDraft;
  quote: Quotation | null;
  /** Duplicate: fill a new quotation from this one (new number, today's date and prices). */
  copyOf?: Quotation | null;
  start: TemplateStart | null;
  busy: boolean;
  actor: { id: string; label: string };
  discountPolicy: { maxPercent: number; canFlat: boolean };
  onClose: () => void;
  onSave: (event: QuotationEvent) => Promise<void>;
}) {
  const { w } = useWords();
  const customers = ledger.customers.filter((c) => !c.archived);
  const from = quote ?? copyOf;
  const [customerText, setCustomerText] = useState(() => {
    const id = order?.customerId ?? from?.customerId;
    const saved = id ? customers.find((c) => c.id === id) : null;
    return saved ? customerLabel(saved) : (order?.customerName ?? from?.customerName ?? '');
  });
  const formId = useId();
  const [phone, setPhone] = useState(order?.customerPhone ?? from?.customerPhone ?? '');
  const [validUntil, setValidUntil] = useState(quote?.validUntil ?? defaultValidUntil());
  const [note, setNote] = useState(from?.note ?? '');
  const [termsAndConditions, setTermsAndConditions] = useState(
    from ? (from.termsAndConditions ?? '') : defaultTerms,
  );
  // Duplicate: the old line each line was copied from, for its old price.
  const [copied] = useState(() => (copyOf ? copyQuotationLines(copyOf, () => crypto.randomUUID()) : null));
  const [lines, setLines] = useState<Line[]>(() => {
    if (order) return order.lines;
    return from
      ? from.lines.map((l, i) => ({
          id: copied ? copied.ids[i] : l.id,
          serviceId: l.serviceId,
          templateInputs: l.templateSnapshot ? editableInputs(l.templateSnapshot) : l.templateInputs,
          templateSnapshot: l.templateSnapshot,
          ...(l.templateSnapshot?.template.custom ? { customTemplate: l.templateSnapshot.template } : {}),
          description: l.description,
          quantity: String(l.quantity),
          width: l.width == null ? '' : String(l.width),
          height: l.height == null ? '' : String(l.height),
          discountDraft: discountDraft(l.discount),
          ...(ledger.services.find((x) => x.id === l.serviceId)?.customPrice
            ? { priceText: (l.unitPrice / 100).toFixed(2) }
            : {}),
        }))
      : start
        ? [
            {
              ...newLine(),
              serviceId: start.templateId,
              templateInputs: start.inputs,
              description: ledger.pricing?.templates.find((t) => t.id === start.templateId)?.name ?? '',
              quantity: start.quantity,
            },
          ]
        : [newLine()];
  });
  const [orderDiscount, setOrderDiscount] = useState<DiscountDraft>(
    () => order?.orderDiscount ?? discountDraft(from?.orderDiscount),
  );
  const [error, setError] = useFeedbackMessage('error');
  const savedCustomer = customers.find((c) => customerLabel(c) === customerText) ?? null;
  // The price list (Wholesale…): the customer's own, unless someone allowed changed it for them.
  const [listPick, setListPick] = useState<{ customer: string; list: string } | null>(() => {
    if (order) return { customer: customerText, list: order.priceList };
    const list = from?.lines.find((l) => l.priceList)?.priceList;
    return from ? { customer: customerText, list: list ?? '' } : null;
  });
  const saleList = listPick?.customer === customerText ? listPick.list : customerList(savedCustomer);
  const services = ledger.services.filter(
    (s) =>
      !s.archived &&
      !s.private &&
      (s.materialId === null || ledger.materials.some((m) => m.id === s.materialId && !m.archived)),
  );
  const input = () => ({
    lines: lines.map(({ discountDraft: draft, priceText, ...l }) => {
      const discount = discountSpec(draft);
      return lineWithDescription(
        {
          ...l,
          ...(saleList ? { priceList: saleList } : {}),
          ...(discount ? { discount } : {}),
          ...(priceText !== undefined ? { unitPrice: typedPrice(priceText) } : {}),
        },
        [
          ...ledger.services,
          ...(ledger.pricing?.templates ?? []).map((t) => ({ id: t.id, description: t.name })),
        ],
        descriptionMode,
      );
    }),
    orderDiscount: discountSpec(orderDiscount),
  });
  const priced = useMemo(() => {
    try {
      const { lines: ls, orderDiscount: od } = input();
      return { ok: priceQuotation(ledger, ls, od, discountPolicy), error: '' };
    } catch (cause) {
      return { ok: null, error: cause instanceof Error ? cause.message : String(cause) };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, orderDiscount, ledger, discountPolicy, descriptionMode, saleList]);
  // Custom (build a price): the item being priced.
  const customAccess = useCustomPrice();
  const [customFor, setCustomFor] = useState<string | null>(null);
  const edit = (id: string, change: Partial<Line>) =>
    setLines((items) => items.map((l) => (l.id === id ? { ...l, ...change } : l)));
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError('');
    try {
      for (const l of lines) units(l.quantity);
      const phoneIssue = savedCustomer ? '' : phoneProblem(phone);
      if (phoneIssue) throw new Error(phoneIssue);
      const event = prepareQuotation(
        ledger,
        {
          id: quote?.id,
          baseVersion: quote?.version,
          customerId: savedCustomer?.id ?? null,
          customerName: savedCustomer ? savedCustomer.name : customerText,
          customerPhone: savedCustomer ? savedCustomer.phone : phone,
          validUntil,
          termsAndConditions,
          note,
          ...input(),
        },
        actor,
        discountPolicy,
      );
      await onSave(event as QuotationEvent);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the quotation.');
    }
  }
  return (
    <Modal
      title={
        quote
          ? `Edit quotation ${quotationRef(quote.id)}`
          : copyOf
            ? `Duplicate quotation ${quotationRef(copyOf.id)}`
            : 'New quotation'
      }
      busy={busy}
      onClose={onClose}
      className="checkout-modal"
      footer={
        <DialogActions form={formId} busy={busy} onCancel={onClose}>
          Save quotation
        </DialogActions>
      }
    >
      {error && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}
      {order && (
        <p className="muted">
          Review prices and terms. Saving creates only a quotation. No payment, stock change or order will be
          recorded. Cancel to return to your order.
        </p>
      )}
      {copyOf && copied && (
        <p className="muted">
          A copy of {quotationRef(copyOf.id)} with a new number, today's date and a new valid-until date.{' '}
          {copyPriceNote({
            quote: copyOf,
            origins: copied.origins,
            items: lines,
            priced: priced.ok,
            error: priced.error,
            money: currency,
          })}
        </p>
      )}
      <form id={formId} onSubmit={submit}>
        <fieldset disabled={busy}>
          <div className="form-grid">
            <ListedCombobox
              label="Customer"
              emptyText="No saved customer matches. The name you typed will be used."
              name="customer"
              options={customers.map(customerLabel)}
              value={customerText}
              onChange={setCustomerText}
            />
            <label>
              Phone
              <input
                type="tel"
                maxLength={40}
                autoComplete="tel"
                data-customer-private
                value={savedCustomer ? savedCustomer.phone : phone}
                disabled={!!savedCustomer}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Optional"
              />
              <small>
                {savedCustomer ? 'Saved customer' : 'Type any name; they need not be a saved customer.'}
              </small>
            </label>
            <label>
              Valid until
              <input
                type="date"
                required
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
              />
            </label>
          </div>
          <PriceListPick
            value={saleList}
            customerList={customerList(savedCustomer)}
            onChange={(list) => setListPick({ customer: customerText, list })}
          />
          <h3>{w('Items')}</h3>
          {lines.map((item, index) => {
            const template =
              item.customTemplate ?? ledger.pricing?.templates.find((t) => t.id === item.serviceId);
            const service = ledger.services.find((s) => s.id === item.serviceId);
            const material = serviceMaterial(ledger, service);
            const line = priced.ok?.lines[index];
            const was = copied ? previousPrice(copied.origins, item, line) : null;
            const templateCheck = template
              ? tryTemplate(ledger, template, item.templateInputs ?? {}, item.quantity)
              : null;
            const quantityVariable = template?.variables.find((v) => v.key === 'quantity');
            return (
              <section className="cart-line" key={item.id}>
                <div className="cart-line-title">
                  <strong>
                    {w('Item')} {index + 1}
                  </strong>
                  {lines.length > 1 && (
                    <button
                      type="button"
                      className="text-button danger-text"
                      onClick={() => setLines((v) => v.filter((l) => l.id !== item.id))}
                    >
                      <Icon name="close" /> Remove
                    </button>
                  )}
                </div>
                <div className="form-grid">
                  <label>
                    {w('Service')}
                    <SearchSelect
                      label={w('Service')}
                      required
                      value={item.serviceId}
                      placeholder={w('Select service')}
                      options={[
                        ...(ledger.pricing?.enabled && customAccess.canBuild
                          ? [customPriceOption('Pricing templates')]
                          : []),
                        ...(item.customTemplate
                          ? [
                              {
                                value: item.customTemplate.id,
                                label: `${item.customTemplate.name} — Custom price`,
                                group: 'Pricing templates',
                              },
                            ]
                          : []),
                        ...(ledger.pricing?.enabled
                          ? ledger.pricing.templates
                              .filter((t) => !t.archived)
                              .map((t) => ({
                                value: t.id,
                                label: `${t.name} — Template`,
                                group: 'Pricing templates',
                              }))
                          : []),
                        ...services.map((s) => ({
                          value: s.id,
                          label: s.customPrice
                            ? `${s.description} — price entered at sale`
                            : maskAmounts(
                                `${s.description} — ${currency(s.price)}${s.priceTiers?.length ? ` · ${tierList(s.price, s.priceTiers)}` : ''}`,
                              ),
                          group: ledger.pricing?.enabled ? w('Services') : undefined,
                        })),
                      ]}
                      onChange={(next) => {
                        if (next === CUSTOM_PRICE) return setCustomFor(item.id);
                        if (next === item.customTemplate?.id) return;
                        const t = ledger.pricing?.templates.find((t) => t.id === next);
                        // A name the app filled in follows the item; a typed description stays.
                        const autoOf = (id: string) =>
                          ledger.pricing?.templates.find((x) => x.id === id)?.name ??
                          ledger.services.find((x) => x.id === id)?.description.slice(0, 500) ??
                          '';
                        edit(item.id, {
                          serviceId: next,
                          customTemplate: undefined,
                          templateSnapshot: undefined,
                          templateInputs: t ? templateDefaults(t) : undefined,
                          priceText: ledger.services.find((x) => x.id === next)?.customPrice
                            ? ((ledger.services.find((x) => x.id === next)?.price ?? 0) / 100).toFixed(2)
                            : undefined,
                          description: nextDescription(
                            item.description,
                            autoOf(item.serviceId),
                            autoOf(next),
                          ),
                          ...(t
                            ? {
                                quantity: String(t.variables.find((v) => v.key === 'quantity')?.default ?? 1),
                              }
                            : {}),
                        });
                      }}
                    />
                  </label>
                  {descriptionMode !== 'hidden' && (
                    <label>
                      Description{descriptionMode === 'optional' ? ' (optional)' : ''}
                      <input
                        aria-label="Description"
                        required={descriptionMode === 'required'}
                        maxLength={500}
                        value={item.description}
                        onChange={(e) => edit(item.id, { description: e.target.value })}
                      />
                    </label>
                  )}
                  <label>
                    {quantityVariable?.label ?? 'Quantity'}
                    <input
                      type="number"
                      min={quantityVariable?.min ?? 0.001}
                      max={quantityVariable?.max ?? 1000000}
                      step={quantityVariable?.integer ? 1 : 0.001}
                      required
                      value={item.quantity}
                      onChange={(e) => edit(item.id, { quantity: e.target.value })}
                    />
                    {templateCheck?.field === 'quantity' && (
                      <small className="danger-text" role="alert">
                        {templateCheck.error}
                      </small>
                    )}
                  </label>
                  {ledger.services.find((x) => x.id === item.serviceId)?.customPrice && (
                    <label>
                      Price per item (₦)
                      <CurrencyInput
                        aria-label="Price per item (₦)"
                        value={item.priceText ?? ''}
                        required
                        onValueChange={(value) => edit(item.id, { priceText: value })}
                      />
                    </label>
                  )}
                  {item.customTemplate && (
                    <CustomPriceLine template={item.customTemplate} onEdit={() => setCustomFor(item.id)} />
                  )}
                  {customFor === item.id && (
                    <CustomPriceDialog
                      ledger={ledger}
                      editing={item.customTemplate}
                      onUse={(t) => {
                        const defaults = templateDefaults(t) as Record<string, number | string>;
                        const kept = item.customTemplate ? (item.templateInputs ?? {}) : {};
                        const inputs = Object.fromEntries(
                          Object.entries(defaults).map(([k, v]) => [k, k in kept ? kept[k] : v]),
                        );
                        edit(item.id, {
                          serviceId: t.id,
                          customTemplate: t,
                          templateSnapshot: undefined,
                          templateInputs: inputs,
                          priceText: undefined,
                          description: item.description.trim() ? item.description : t.name,
                          quantity: String(inputs.quantity ?? 1),
                        });
                      }}
                      onClose={() => setCustomFor(null)}
                    />
                  )}
                  {template && (
                    <TemplateInputs
                      template={template}
                      ledger={ledger}
                      errorField={templateCheck?.field}
                      error={templateCheck?.error}
                      value={item.templateInputs ?? {}}
                      onChange={(value) => edit(item.id, { templateInputs: value })}
                    />
                  )}
                  {material?.requireSize && (
                    <>
                      <label>
                        Width
                        <input
                          type="number"
                          min="0.001"
                          step="0.001"
                          required
                          value={item.width}
                          onChange={(e) => edit(item.id, { width: e.target.value })}
                        />
                      </label>
                      <label>
                        Height
                        <input
                          type="number"
                          min="0.001"
                          step="0.001"
                          required
                          value={item.height}
                          onChange={(e) => edit(item.id, { height: e.target.value })}
                        />
                      </label>
                    </>
                  )}
                </div>
                {(discountPolicy.maxPercent > 0 || item.discountDraft.kind) && (
                  <DiscountFields
                    label="Item discount"
                    value={item.discountDraft}
                    allowFlat={discountPolicy.canFlat}
                    maxPercent={discountPolicy.maxPercent}
                    onChange={(value) => edit(item.id, { discountDraft: value })}
                  />
                )}
                {line && (
                  <p>
                    {currency(line.unitPrice)} each · <strong>{currency(line.amount)}</strong>
                    {line.discountAmount > 0 && (
                      <small>
                        {' '}
                        (price {currency(line.grossAmount)}, discount -{currency(line.discountAmount)})
                      </small>
                    )}
                    {was !== null && <small> · was {currency(was)} each</small>}
                  </p>
                )}
                {template && (
                  <TemplateEstimate
                    ledger={ledger}
                    template={template}
                    inputs={item.templateInputs ?? {}}
                    quantity={item.quantity}
                    amount={line?.amount}
                    error=""
                  />
                )}
              </section>
            );
          })}
          <button
            type="button"
            className="secondary"
            disabled={lines.length >= 50}
            onClick={() => setLines((v) => [...v, newLine()])}
          >
            <Icon name="add" /> Add another item
          </button>
          {(discountPolicy.canFlat || orderDiscount.kind) && (
            <DiscountFields
              label="Quotation discount"
              value={orderDiscount}
              allowFlat={discountPolicy.canFlat}
              maxPercent={discountPolicy.maxPercent}
              onChange={setOrderDiscount}
            />
          )}
          <label>
            Note
            <textarea
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional: delivery time, terms, design notes"
            />
          </label>
          <label>
            Quotation terms &amp; conditions
            <textarea
              maxLength={5000}
              aria-label="Quotation terms & conditions"
              value={termsAndConditions}
              onChange={(e) => setTermsAndConditions(e.target.value)}
            />
          </label>
          <DefaultTermsButton
            value={termsAndConditions}
            defaults={defaultTerms}
            kind="quotation"
            onUse={setTermsAndConditions}
          />
          <TemplateDiscountWarning jobs={priced.ok?.lines ?? []} allowed={discountPolicy.canFlat} />
          <div className="cart-total" role="status">
            {priced.ok ? (
              <>
                {priced.ok.discountTotal > 0 && (
                  <small>
                    Subtotal {currency(priced.ok.subtotal)} · Discount -{currency(priced.ok.discountTotal)}
                  </small>
                )}
                <span>
                  Total <strong>{currency(priced.ok.total)}</strong>
                </span>
              </>
            ) : (
              <small>
                {lines.some((l) => l.serviceId) ? priced.error : 'Choose what you are quoting for.'}
              </small>
            )}
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
