import type { OrderQuoteDraft } from './QuotationsPage';
import { customerInfo } from './customer-privacy.mjs';
import { useSuggestionList } from './useSuggestionList';
import { endEntry, keepSelectionOnEntry, selectOnFocus } from './select-on-entry';
import { currency, maskAmounts } from './screen-money';
import { checkoutServices, partnerRate } from './partner-prices.mjs';
import { partnerItem, partnerSplit } from './partners.mjs';
import { useTeam } from './TeamContext';
import { AssignDraftButton, assignDraft, type AssignDraft, type AssignVendors } from './TeamAssign';
import { belowMinimum, minOrderRule } from './min-order.mjs';
import { customerList } from './price-lists.mjs';
import { ListNote, PriceListPick } from './PriceListPick';
import DefaultTermsButton from './DefaultTermsButton';
import TemplateDiscountWarning from './TemplateDiscountWarning';
import { defaultMethod, defaultSource } from './business-options.mjs';
import { defaultMoneyAccount } from './operations.mjs';
import SplitPayment, { SPLIT, splitParts, splitTotal, startSplit, type SplitRow } from './SplitPayment';
import { notEnoughStock } from './stock-rule.mjs';
import DialogActions from './DialogActions';
import { TemplateInputs, TemplateEstimate, tryTemplate } from './TemplateFields';
import { serviceMaterial } from './material-choice.mjs';
import { editableInputs, templateDefaults } from './pricing-templates.mjs';
import type { PricingTemplate, TemplateSnapshot } from './types';
import {
  CUSTOM_PRICE,
  CustomPriceDialog,
  CustomPriceLine,
  customPriceOption,
  useCustomPrice,
} from './CustomPrice';
import { lineWithDescription, nextDescription } from './job-batches.mjs';
import SearchSelect from './SearchSelect';
import { useFeedbackMessage } from './Feedback';
import { useBusinessOptions } from './BusinessOptionsContext';
import { StepsDialog } from './StepBuilder';
import { itemSteps, stagesToSteps, stepsWorkflow, validSteps } from './workflow-steps.mjs';
import { spanLabel, stagePlan } from './stage-time.mjs';
import CurrencyInput from './CurrencyInput';
import { useEffect, useId, useState, useRef, useLayoutEffect } from 'react';
import Modal from './Modal';
import { rebalanceManualAllocations } from './manual-allocation.mjs';
import Icon from './Icon';
import CustomerEditor from './CustomerEditor';
import {
  prepareCheckout,
  quoteLine,
  paymentPlan,
  walletBalance,
  unpaidJobs,
  stockCountEvent,
  offlineCustomerClash,
} from './checkout.mjs';
import { applyCustomerEvent } from './customers.mjs';
import { jobBalance, customerBalance, money } from './domain.mjs';
import type { Ledger, CustomerEvent, CheckoutEvent, CheckoutRecord, Step } from './types';
import { defaultDueAt, durationLabel, fromLocalInput, toLocalInput } from './job-deadlines.mjs';
import { jobSettingsDefaults } from './business-branding.mjs';
import { applyOrderDiscount } from './discounts.mjs';
import { packList, packSummary } from './pack-prices.mjs';
import { tierList } from './price-tiers.mjs';
import { useWords } from './Words';
import { alphabetical } from './alphabetical.mjs';
import { WALK_IN_NAME, WALK_IN_PHONE, walkInCustomer, walkInEvent } from './quick-sale.mjs';
type JobSettings = ReturnType<typeof jobSettingsDefaults>;
type Props = {
  ledger: Ledger;
  actor: { id: string; label: string };
  busy: boolean;
  paymentOnly?: boolean;
  renderQuote?: (draft: OrderQuoteDraft, back: () => void) => React.ReactElement;
  initialCustomer?: string;
  initialCheckout?: CheckoutRecord;
  onSave: (event: CheckoutEvent) => Promise<CheckoutRecord>;
  onClose: () => void;
  onReceipt: (record: CheckoutRecord) => void;
  /** Business defaults: new-job deadline and how the payment amount starts. */
  jobSettings?: JobSettings;
  defaultTerms?: string;
  /** What this user may discount: the cap per job (%) and whether flat/whole-order is allowed. */
  discountPolicy?: { maxPercent: number; canFlat: boolean };
  /** Admins and above may give a job another workflow than its item's. */
  canChooseWorkflow?: boolean;
  /** Start from an accepted quotation: its lines, customer and discounts. */
  fromQuotation?: QuotationStart;
  /** Start with one template line, priced on the Pricing Templates page. */
  startTemplate?: { templateId: string; inputs: Record<string, number | string>; quantity: string };
  /** Resume a held sale (Hold sale). */
  held?: HeldSale;
  /** Put this cart aside on this device to serve someone else (Hold sale). */
  onHold?: (sale: HeldSale) => void;
};
/** A sale put aside on this device (held-sales.mjs). */
export type HeldSale = {
  id: string;
  kind: 'checkout' | 'quick';
  heldAt: string;
  heldBy: string;
  customerName: string;
  items: string[];
  total: number | null;
  data: Record<string, unknown>;
  /** The branch it was held in (left out = main): it is resumed only there. */
  branchId?: string;
};
type HeldCheckout = {
  lines: CartLine[];
  customerId: string;
  query: string;
  newCustomer: CustomerEvent | null;
  orderDiscount: DiscountDraft;
  termsAndConditions: string;
  /** The price list the sale is on ('' = retail). */
  priceList?: string;
  /** An order from a quotation keeps its quotation while held. */
  fromQuotation?: QuotationStart;
};
/** The quotation a held sale was started from, if any. */
export const heldQuotation = (sale: HeldSale | undefined | null) =>
  sale?.kind === 'checkout' ? (sale.data as HeldCheckout).fromQuotation : undefined;
export type QuotationStart = {
  /** The quotation's ID: the sale carries it and marks it converted in the same save. */
  quotationId: string;
  reference: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  lines: {
    serviceId: string;
    templateInputs?: Record<string, number | string>;
    templateSnapshot?: TemplateSnapshot;
    description: string;
    quantity: number;
    width: number | null;
    height: number | null;
    discount?: { kind: string; value: number; reason?: string };
    /** The price entered on the quotation, for a custom-price service. */
    unitPrice?: number;
    /** The price list it was quoted on (left out = retail). */
    priceList?: string;
  }[];
  orderDiscount: { kind: string; value: number; reason?: string } | null;
  changes: string[];
};
export type DiscountDraft = { kind: '' | 'percent' | 'amount'; value: string; reason: string };
export const noDiscount = (): DiscountDraft => ({ kind: '', value: '', reason: '' });
/** The discount as typed → the stored form (percent, or kobo for an amount). */
export const discountSpec = (d: DiscountDraft) =>
  d.kind
    ? {
        kind: d.kind,
        value: d.kind === 'percent' ? Number(d.value || 0) : money(d.value || '0'),
        reason: d.reason,
      }
    : null;
export const discountDraft = (
  spec?: { kind: string; value: number; reason?: string } | null,
): DiscountDraft =>
  spec
    ? {
        kind: spec.kind as DiscountDraft['kind'],
        value: spec.kind === 'percent' ? String(spec.value) : (spec.value / 100).toFixed(2),
        reason: spec.reason ?? '',
      }
    : noDiscount();
/** Discount type, value and optional reason, for one job or the whole order. */
export function DiscountFields({
  label,
  value,
  allowFlat,
  maxPercent,
  onChange,
}: {
  label: string;
  value: DiscountDraft;
  allowFlat: boolean;
  maxPercent: number;
  onChange: (value: DiscountDraft) => void;
}) {
  return (
    <div className="discount-fields">
      <label>
        {label}
        <select
          aria-label={label}
          value={value.kind}
          onChange={(e) => onChange({ ...value, kind: e.target.value as DiscountDraft['kind'] })}
        >
          <option value="">No discount</option>
          <option value="percent">Percentage (%)</option>
          {(allowFlat || value.kind === 'amount') && <option value="amount">Amount (₦)</option>}
        </select>
      </label>
      {value.kind && (
        <>
          <label>
            {value.kind === 'percent' ? `Percentage (up to ${maxPercent}%)` : 'Amount (₦)'}
            {value.kind === 'percent' ? (
              <input
                aria-label={`${label} percentage`}
                type="number"
                min="0"
                max={maxPercent}
                step="0.5"
                value={value.value}
                onChange={(e) => onChange({ ...value, value: e.target.value })}
              />
            ) : (
              <CurrencyInput
                aria-label={`${label} amount`}
                value={value.value}
                onValueChange={(amount) => onChange({ ...value, value: amount })}
              />
            )}
          </label>
          <label>
            Reason (optional)
            <input
              aria-label={`${label} reason`}
              maxLength={200}
              value={value.reason}
              onChange={(e) => onChange({ ...value, reason: e.target.value })}
            />
          </label>
        </>
      )}
    </div>
  );
}
type ManualAllocationState = { amounts: Record<string, string>; editedOrder: string[] };
function balanceDraft(
  state: ManualAllocationState,
  limits: Record<string, number>,
  budget: number,
  editedId: string | null = null,
  value?: string,
): ManualAllocationState {
  const draft = editedId ? { ...state.amounts, [editedId]: value ?? '' } : state.amounts;
  const numbers = Object.fromEntries(Object.keys(limits).map((id) => [id, money(draft[id] || '0')]));
  const balanced = rebalanceManualAllocations(numbers, limits, budget, state.editedOrder, editedId);
  const amounts: Record<string, string> = Object.fromEntries(
    Object.entries(balanced.amounts).map(([id, n]) => [
      id,
      n === numbers[id] ? (draft[id] ?? '') : (Number(n) / 100).toFixed(2),
    ]),
  );
  const next = { amounts, editedOrder: balanced.editedOrder };
  return JSON.stringify(next) === JSON.stringify(state) ? state : next;
}
type CartLine = {
  /** A partner's item sold to someone else (Admins and above): the reason. */
  partnerOverride?: string;
  templateInputs?: Record<string, number | string>;
  templateSnapshot?: TemplateSnapshot;
  /** Custom (build a price): the line's one-time template (plans/custom-service.md). */
  customTemplate?: PricingTemplate;
  templateStockIds?: Record<string, string>;
  id: string;
  serviceId: string;
  description: string;
  quantity: string;
  width: string;
  height: string;
  source: string;
  sourceNote: string;
  /** Deadline as an ISO time, or '' for none. */
  dueAt?: string;
  /**
   * Fields this job set for itself instead of following the order's (Received through, Source
   * details, Deadline). Without a mark, a value different from the order's counts as its own.
   */
  own?: Partial<Record<OrderField, boolean>>;
  workflow?: string[];
  /** Older: the saved workflow it followed. */
  workflowId?: string;
  workflowName?: string;
  stageHours?: Record<string, number>;
  /** Timed by ratio: each stage's share (%) of the job's time. */
  stageShares?: Record<string, number>;
  /** Team work: who does this job ('' the whole job, or a stage), assigned after the sale (App completeCheckout). */
  assignTo?: AssignDraft | string[];
  /** Team work: stages (or '' the whole job) outsourced at checkout, assigned with the people. */
  assignVendors?: AssignVendors;
  /** Steps an Admin is changing for this job (sent as workflow and stageHours). */
  steps?: Step[];
  /** This job's own discount, as typed. */
  discountDraft?: DiscountDraft;
  /** A custom-price service: the price per item as typed (₦). */
  priceText?: string;
};
/** A cart line as checkout expects it: the typed discount becomes the stored discount. */
const typedPrice = (text: string) => {
  try {
    return text.trim() ? money(text) : Number.NaN;
  } catch {
    return Number.NaN;
  }
};
/**
 * Under a deadline: a warning when the job's step times don't fit before it (each step's time is
 * then shrunk to fit; stage-time.mjs).
 */
function TightDeadline({
  line,
  jobStages,
  stageHours,
}: {
  line: Record<string, any>;
  jobStages: string[];
  stageHours?: Record<string, number>;
}) {
  if (!line.dueAt) return null;
  const plan = stagePlan(
    {
      createdAt: new Date().toISOString(),
      productionStatus: 'Added',
      workflow: line.workflow ?? jobStages,
      stageHours: line.stageHours,
      stageShares: line.stageShares,
      dueAt: line.dueAt,
    },
    stageHours,
    { fromSale: true },
  );
  if (!plan?.tight) return null;
  return (
    <small className="notice" role="status">
      Tight deadline: the steps take {spanLabel(plan.needed)}, but only {spanLabel(plan.available)} is left.
      {line.stageShares
        ? ' Each step keeps its share of the time left.'
        : " Each step's time is shrunk to fit."}
    </small>
  );
}
const stepsOrTyped = (steps: Step[]) => {
  try {
    return validSteps(steps, 'Job steps');
  } catch {
    return steps.map((s) => ({ ...s, name: s.name.trim() }));
  }
};
const toLine = ({ discountDraft: draft, priceText, steps, ...line }: CartLine) => {
  // Steps an Admin changed: the job's stages and their hours (while being typed, the sale's own
  // check reports a step left without a name).
  const flow = steps ? stepsWorkflow(stepsOrTyped(steps)) : null;
  const item = flow
    ? {
        ...line,
        workflow: flow.stages,
        stageHours: Object.keys(flow.hours).length ? flow.hours : undefined,
        stageShares: flow.shares,
      }
    : line;
  const discount = draft ? discountSpec(draft) : null;
  const priced = priceText === undefined ? item : { ...item, unitPrice: typedPrice(priceText) };
  return discount ? { ...priced, discount } : priced;
};
/** The typed price for a custom-price service's line, from its saved price per item. */
const priceTextFor = (ledger: Ledger, serviceId: string, unitPrice?: number) =>
  ledger.services.find((s) => s.id === serviceId)?.customPrice
    ? { priceText: ((unitPrice ?? 0) / 100).toFixed(2) }
    : {};
/** Set once for the whole order; each job follows them unless it sets its own. */
type OrderField = 'source' | 'sourceNote' | 'dueAt';
type OrderFields = Record<OrderField, string>;
const orderFieldKeys: OrderField[] = ['source', 'sourceNote', 'dueAt'];
/** A job's value differs from the order's on purpose (marked) or because it was saved that way. */
const ownsField = (item: CartLine, key: OrderField, order: OrderFields) =>
  item.own?.[key] ?? (item[key] ?? '') !== order[key];
const deadlineLabel = (iso: string) =>
  iso
    ? new Date(iso).toLocaleString('en-NG', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'Africa/Lagos',
      })
    : 'none';
const line = (): CartLine => ({
  id: crypto.randomUUID(),
  serviceId: '',
  description: '',
  quantity: '1',
  width: '',
  height: '',
  source: 'In shop / USB',
  sourceNote: '',
});
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
export default function CheckoutEditor({
  ledger,
  actor,
  busy,
  paymentOnly = false,
  renderQuote,
  initialCustomer = '',
  initialCheckout,
  onSave,
  onClose,
  onReceipt,
  jobSettings = jobSettingsDefaults(),
  defaultTerms = '',
  discountPolicy = { maxPercent: 0, canFlat: false },
  canChooseWorkflow = false,
  fromQuotation,
  startTemplate,
  held,
  onHold,
}: Props) {
  const resumed = held?.kind === 'checkout' ? (held.data as HeldCheckout) : null;
  const [termsAndConditions, setTermsAndConditions] = useState(
    resumed
      ? resumed.termsAndConditions
      : initialCheckout
        ? (initialCheckout.termsAndConditions ?? '')
        : defaultTerms,
  );
  const formId = useId();
  const options = useBusinessOptions(),
    jobSources = options.jobSources;
  const { w, stage } = useWords();
  const team = useTeam();
  // A job's stages and hours: its item's own steps, else the business's usual ones.
  const workflowLine = (id: string, custom?: PricingTemplate): Partial<CartLine> => {
    const production =
      custom?.production ??
      working.pricing?.templates.find((t) => t.id === id)?.production ??
      working.services.find((s) => s.id === id)?.production;
    const service = working.services.find((s) => s.id === id);
    const flow = stepsWorkflow(itemSteps(options, production, service?.shelfItem ? 'shelf' : 'service'));
    return {
      workflow: flow.stages,
      workflowId: undefined,
      workflowName: undefined,
      stageHours: Object.keys(flow.hours).length ? flow.hours : undefined,
      stageShares: flow.shares,
      steps: undefined,
    };
  };
  const [stepsFor, setStepsFor] = useState<string | null>(null);
  // Custom (build a price): the line being priced, and its custom price when changing it.
  const customAccess = useCustomPrice();
  const [customFor, setCustomFor] = useState<string | null>(null);
  const useCustom = (lineId: string, t: PricingTemplate) =>
    setLines((items) =>
      items.map((l) => {
        if (l.id !== lineId) return l;
        // Inputs the builder kept keep what was typed; new ones start at their defaults.
        const defaults = templateDefaults(t) as Record<string, number | string>;
        const kept = l.customTemplate ? (l.templateInputs ?? {}) : {};
        const inputs = Object.fromEntries(
          Object.entries(defaults).map(([k, v]) => [k, k in kept ? kept[k] : v]),
        );
        return {
          ...l,
          serviceId: t.id,
          ...workflowLine(t.id, t),
          customTemplate: t,
          templateSnapshot: undefined,
          templateInputs: inputs,
          templateStockIds: {},
          priceText: undefined,
          description: l.description.trim() ? l.description : t.name,
          quantity: String(inputs.quantity ?? t.variables.find((v) => v.key === 'quantity')?.default ?? 1),
        };
      }),
    );
  const orderDefaults = (): OrderFields => ({
    source: defaultSource(options),
    sourceNote: '',
    dueAt: defaultDueAt(jobSettings.defaultDuration),
  });
  const newLine = (order: OrderFields = orderDefaults()) => ({
    ...line(),
    source: order.source,
    sourceNote: order.sourceNote,
    workflow: [...options.jobStages],
    dueAt: order.dueAt,
  });
  const [lines, setLines] = useState<CartLine[]>(() =>
    resumed
      ? resumed.lines.map((l) => ({ ...l }))
      : initialCheckout
        ? initialCheckout.jobs.map((j) => ({
            ...line(),
            ...j,
            ...(j.templateSnapshot ? { templateInputs: editableInputs(j.templateSnapshot) } : {}),
            ...(j.templateSnapshot?.template.custom ? { customTemplate: j.templateSnapshot.template } : {}),
            ...priceTextFor(ledger, j.serviceId, j.unitPrice),
            quantity: String(j.quantity),
            width: j.width == null ? '' : String(j.width),
            height: j.height == null ? '' : String(j.height),
            source: j.source ?? 'In shop / USB',
            sourceNote: j.sourceNote ?? '',
            dueAt: j.dueAt ?? '',
            discountDraft: discountDraft(j.discount),
          }))
        : fromQuotation
          ? fromQuotation.lines.map((q) => ({
              ...newLine(),
              serviceId: q.serviceId,
              templateInputs: q.templateSnapshot ? editableInputs(q.templateSnapshot) : q.templateInputs,
              ...priceTextFor(ledger, q.serviceId, q.unitPrice),
              templateSnapshot: q.templateSnapshot,
              ...(q.templateSnapshot?.template.custom ? { customTemplate: q.templateSnapshot.template } : {}),
              templateStockIds: q.templateSnapshot
                ? Object.fromEntries(q.templateSnapshot.stock.map((s) => [s.materialId, crypto.randomUUID()]))
                : undefined,
              description: q.description,
              quantity: String(q.quantity),
              width: q.width == null ? '' : String(q.width),
              height: q.height == null ? '' : String(q.height),
              discountDraft: discountDraft(q.discount),
            }))
          : paymentOnly
            ? []
            : startTemplate
              ? [
                  {
                    ...newLine(),
                    serviceId: startTemplate.templateId,
                    templateInputs: startTemplate.inputs,
                    templateStockIds: {},
                    description:
                      ledger.pricing?.templates.find((t) => t.id === startTemplate.templateId)?.name ?? '',
                    quantity: startTemplate.quantity,
                  },
                ]
              : [newLine()],
  );
  // Received through, Source details and Deadline for the whole order: from the first job when an
  // order is reopened, else the business defaults. Jobs that follow the order change with it.
  const [orderFields, setOrderFields] = useState<OrderFields>(() =>
    lines[0]
      ? { source: lines[0].source, sourceNote: lines[0].sourceNote, dueAt: lines[0].dueAt ?? '' }
      : orderDefaults(),
  );
  const setOrderField = (key: OrderField, value: string) => {
    setLines((items) =>
      items.map((item) => (ownsField(item, key, orderFields) ? item : { ...item, [key]: value })),
    );
    setOrderFields((current) => ({ ...current, [key]: value }));
  };
  /** A job's own value for an order field (or back to following the order with `follow`). */
  const setOwnField = (id: string, key: OrderField, value: string, follow = false) =>
    setLines((items) =>
      items.map((item) =>
        item.id === id
          ? { ...item, [key]: follow ? orderFields[key] : value, own: { ...item.own, [key]: !follow } }
          : item,
      ),
    );
  // A customer added offline can clash with one created elsewhere in the meantime (for
  // example the same phone number). Detect it once so the reviewer picks a customer instead
  // of the editor failing while it tries to apply the offline customer.
  const [offlineCustomer] = useState(() => {
    const event = initialCheckout?.newCustomer ?? null;
    return { event, clash: offlineCustomerClash(ledger, event) };
  });
  const clash = offlineCustomer.clash;
  // A new sale starts on the walk-in customer: the cashier types a name only when there is one. The
  // shared "Walk-in customer" record is made with the first walk-in sale, as on Quick sale.
  const [walkIn] = useState(() => {
    if (paymentOnly || resumed || initialCheckout || fromQuotation || initialCustomer) return null;
    const saved = walkInCustomer(ledger) as { id: string } | null;
    const event = saved ? null : (walkInEvent(actor) as unknown as CustomerEvent);
    return { id: saved?.id ?? event!.data.id, event };
  });
  const [customerId, setCustomerId] = useState(
    resumed
      ? resumed.customerId
      : clash
        ? ''
        : (walkIn?.id ?? initialCheckout?.customerId ?? (initialCustomer || fromQuotation?.customerId || '')),
  );
  const [query, setQuery] = useState(
    resumed
      ? resumed.query
      : clash
        ? ''
        : walkIn
          ? WALK_IN_NAME
          : (ledger.customers.find(
              (c) => c.id === (initialCheckout?.customerId ?? (initialCustomer || fromQuotation?.customerId)),
            )?.name ??
            offlineCustomer.event?.data.name ??
            fromQuotation?.customerName ??
            ''),
  );
  // The price list the sale is on (Wholesale…): the customer's own, unless someone allowed changed it.
  const [saleList, setSaleList] = useState<string>(() => {
    if (resumed) return resumed.priceList ?? '';
    if (initialCheckout) return initialCheckout.jobs.find((j) => j.priceList)?.priceList ?? '';
    if (fromQuotation) return fromQuotation.lines.find((l) => l.priceList)?.priceList ?? '';
    return customerList(ledger.customers.find((c) => c.id === (initialCustomer || '')));
  });
  const [suggest, setSuggest] = useState(false),
    [active, setActive] = useState(0),
    [addingCustomer, setAddingCustomer] = useState(false);
  const [newCustomer, setNewCustomer] = useState<CustomerEvent | null>(
    resumed ? resumed.newCustomer : clash ? null : (offlineCustomer.event ?? walkIn?.event ?? null),
  );
  const [cashOverride, setCashOverride] = useState<string | null>(
    initialCheckout ? (initialCheckout.cashReceived / 100).toFixed(2) : null,
  );
  const [useWallet, setUseWallet] = useState(initialCheckout?.useWallet ?? true),
    [manual, setManual] = useState(!!initialCheckout?.override);
  const [manualAllocations, setManualAllocations] = useState<ManualAllocationState>(() => ({
    amounts: Object.fromEntries(
      (initialCheckout?.override ?? []).map((a) => [a.jobId, (a.amount / 100).toFixed(2)]),
    ),
    editedOrder: [],
  }));
  const allocations = manualAllocations.amounts;
  const availableMethods = options.paymentMethods.filter((item) => item.enabled);
  const [methodLabel, setMethodLabel] = useState(
    initialCheckout?.methodLabel ??
      initialCheckout?.method ??
      defaultMethod(availableMethods, options.defaultIncomeMethod)?.label ??
      '',
  );
  const originalMethodLabel = initialCheckout?.methodLabel ?? initialCheckout?.method;
  // Reviewing a pending sale: the methods it was paid by stay choosable, even if switched off since
  // (AUD-37: each part of a split too).
  const originalMethods = initialCheckout
    ? [
        { label: originalMethodLabel!, kind: initialCheckout.method },
        ...(initialCheckout.splits ?? []).map((p) => ({ label: p.methodLabel ?? p.method, kind: p.method })),
      ]
    : [];
  const missing = originalMethods.filter(
    (m, i) =>
      originalMethods.findIndex((x) => x.label === m.label) === i &&
      !availableMethods.some((item) => item.label === m.label && item.kind === m.kind),
  );
  const paymentMethods: { label: string; kind: string; enabled: boolean; displayLabel?: string }[] =
    missing.length
      ? [
          ...missing.map((m) => ({ ...m, enabled: true })),
          ...availableMethods.filter((item) => !missing.some((m) => m.label === item.label)),
        ]
      : availableMethods;
  const method = paymentMethods.find((item) => item.label === methodLabel)?.kind ?? '';
  const [accountChoice, setAccountChoice] = useState<string | null>(
    initialCheckout ? (initialCheckout.accountId ?? '') : null,
  );
  const selectedAccount = defaultMoneyAccount(ledger, methodLabel);
  const [paidOn, setPaidOn] = useState(initialCheckout?.paidOn ?? today()),
    [reference, setReference] = useState(initialCheckout?.reference ?? ''),
    [error, setError] = useFeedbackMessage('error');
  const [stockReviewConfirmed, setStockReviewConfirmed] = useState(false),
    [countedMaterialJobs, setCountedMaterialJobs] = useState<string[]>(
      initialCheckout?.countedMaterialJobs ?? [],
    );
  const countedReviewJobs =
    initialCheckout?.jobs.filter(
      (job) =>
        job.materialId &&
        ((job.stockCountEventId ?? null) !== stockCountEvent(ledger, job.materialId) ||
          (initialCheckout.countedMaterialJobs ?? []).includes(job.id)),
    ) ?? [];
  const stockCountChanged = countedReviewJobs.length > 0;
  const working: Ledger =
    newCustomer && !ledger.customers.some((c) => c.id === newCustomer.data.id)
      ? applyCustomerEvent(ledger, newCustomer)
      : ledger;
  const customer = working.customers.find((c) => c.id === customerId && !c.archived);
  const suggestions = useSuggestionList(suggest, active, query);
  const matches = alphabetical(
    working.customers.filter(
      (c) => !c.archived && `${c.name} ${c.phone}`.toLowerCase().includes(query.toLowerCase()),
    ),
    (c) => c.name,
  ).slice(0, 8);
  // Only append an unambiguous customer name. Shared names and partial phone numbers need a choice.
  const customerInput = useRef<HTMLInputElement>(null);
  const [appendName, setAppendName] = useState(false);
  const completion =
    suggest &&
    appendName &&
    matches.length === 1 &&
    matches[0].name.toLowerCase().startsWith(query.toLowerCase())
      ? matches[0]
      : null;
  useLayoutEffect(() => {
    if (completion) customerInput.current?.setSelectionRange(query.length, completion.name.length);
  }, [completion, query]);
  const choose = (id: string, name: string) => {
    if (!initialCheckout && id !== customerId) setCashOverride(null);
    setCustomerId(id);
    // A different customer: the sale moves to their price list.
    if (id !== customerId) setSaleList(customerList(working.customers.find((c) => c.id === id)));
    setNewCustomer((current) => (current && current.data.id !== id ? null : current));
    setQuery(name);
    setSuggest(false);
    setManual(false);
    setManualAllocations({ amounts: {}, editedOrder: [] });
  };
  const editLine = (id: string, key: string, value: string) =>
    setLines((items) => items.map((item) => (item.id === id ? { ...item, [key]: value } : item)));
  const [orderDiscount, setOrderDiscount] = useState<DiscountDraft>(() =>
    resumed
      ? resumed.orderDiscount
      : discountDraft(initialCheckout?.orderDiscount ?? fromQuotation?.orderDiscount),
  );
  const cartLines = lines.map((line) =>
    lineWithDescription(
      { ...toLine(line), priceList: saleList || undefined },
      [
        ...working.services,
        ...(working.pricing?.templates ?? []).map((t) => ({ id: t.id, description: t.name })),
      ],
      jobSettings.descriptionMode,
    ),
  );
  const quotedLines = cartLines.map((item) => {
    try {
      return quoteLine(working, item, false, customerId);
    } catch {
      return null;
    }
  });
  // Prices after each job's discount and the order discount shared by price.
  const price = () =>
    applyOrderDiscount(
      quotedLines as NonNullable<(typeof quotedLines)[number]>[],
      discountSpec(orderDiscount),
    );
  let priced: ReturnType<typeof price> | null = null;
  try {
    if (quotedLines.every((item) => item !== null)) priced = price();
  } catch {
    priced = null;
  }
  const cartReady = priced !== null;
  const cartTotal = priced ? priced.jobs.reduce((sum, item) => sum + item.amount, 0) : null;
  const cartGross = priced
    ? priced.jobs.reduce((sum, item) => sum + (item.grossAmount ?? item.amount), 0)
    : 0;
  const jobs = priced
    ? [
        ...working.jobs,
        ...priced.jobs
          .filter((item) => item && !working.jobs.some((job) => job.id === item.id))
          .map((item, index) => ({
            ...item!,
            customerId,
            createdAt: initialCheckout?.createdAt ?? new Date().toISOString(),
            checkoutPosition: index,
          })),
      ]
    : working.jobs;
  const paymentLedger = { ...working, jobs };
  const previousBalance = customer ? customerBalance(working, customer.id) : 0;
  const availableWallet = customer && useWallet ? walletBalance(working, customer.id) : 0;
  const recommended = cartTotal === null ? null : Math.max(0, cartTotal + previousBalance - availableWallet);
  // The business chooses whether the amount starts at the recommended payment or at zero.
  const prefill = jobSettings.paymentPrefill === 'zero' ? 0 : (recommended ?? 0);
  // Split payment: the money received is the total of the parts.
  // AUD-37: a pending split sale under review opens with its parts, as they were sold.
  const originalSplit: SplitRow[] | null = initialCheckout?.splits?.length
    ? initialCheckout.splits.map((p) => ({
        methodLabel: p.methodLabel ?? p.method,
        amount: (p.amount / 100).toFixed(2),
      }))
    : null;
  const [splitRows, setSplitRows] = useState<SplitRow[] | null>(originalSplit);
  const splitChanged = !!originalSplit && JSON.stringify(splitRows) !== JSON.stringify(originalSplit);
  const cash = splitRows
    ? (splitTotal(splitRows) / 100).toFixed(2)
    : (cashOverride ?? (prefill / 100).toFixed(2));
  const parts = (() => {
    if (!splitRows) return null;
    try {
      return splitParts(ledger, splitRows, paymentMethods);
    } catch {
      return [];
    }
  })();
  const payMethod = parts?.length ? parts[0].method : method;
  const payLabel = parts?.length ? parts[0].methodLabel : methodLabel;
  let preview: CheckoutEvent | null = null,
    previewError = '';
  try {
    if (customer)
      preview = prepareCheckout(
        ledger,
        {
          customerId,
          termsAndConditions,
          newCustomer,
          lines: cartLines,
          countedMaterialJobs,
          orderDiscount: discountSpec(orderDiscount),
          discountPolicy,
          cashReceived: money(cash || '0'),
          useWallet,
          override: manual
            ? Object.entries(allocations)
                .filter(([, n]) => money(n || '0') > 0)
                .map(([jobId, n]) => ({ jobId, amount: money(n) }))
            : null,
          method: payMethod,
          methodLabel: payLabel,
          accountId: parts?.length ? (defaultMoneyAccount(ledger, payLabel) ?? undefined) : selectedAccount,
          ...(splitRows ? { splits: splitParts(ledger, splitRows, paymentMethods) } : {}),
          paidOn,
          reference,
        },
        actor,
        'preview',
        initialCheckout?.createdAt ?? new Date().toISOString(),
      ) as CheckoutEvent;
  } catch (cause) {
    previewError = cause instanceof Error ? cause.message : String(cause);
  }
  // A walk-in buyer cannot be followed up for money: they pay in full, as on Quick sale.
  const walkInShort =
    !!customer &&
    !paymentOnly &&
    customer.name.trim().toLowerCase() === WALK_IN_NAME.toLowerCase() &&
    !/\d/.test(customer.phone ?? '') &&
    !!preview &&
    preview.data.outstandingAfter > 0;
  const walkInShortMessage =
    'A walk-in customer pays in full. Take the full amount, or choose or add a customer who can owe a balance.';
  const outstanding = customer ? unpaidJobs(paymentLedger, customer.id) : [];
  function override() {
    try {
      const plan = paymentPlan(paymentLedger, customerId, money(cash || '0'), useWallet);
      setManualAllocations({
        amounts: Object.fromEntries(
          plan.allocations.map((a: { jobId: string; amount: number }) => [
            a.jobId,
            (a.amount / 100).toFixed(2),
          ]),
        ),
        editedOrder: [],
      });
      setManual(true);
    } catch (cause) {
      setError(String(cause));
    }
  }
  const limits: Record<string, number> = Object.fromEntries(
    outstanding.map((job: { id: string }) => [job.id, jobBalance(paymentLedger, job).outstanding]),
  );
  const limitsKey = JSON.stringify(limits);
  let allocationBudget: number | null = null;
  try {
    const funds = money(cash || '0') + (useWallet && customer ? walletBalance(working, customer.id) : 0);
    if (customer && cartReady && Number.isSafeInteger(funds) && funds >= 0) allocationBudget = funds;
  } catch {}
  useEffect(() => {
    if (busy || !manual || allocationBudget === null) return;
    const currentLimits = JSON.parse(limitsKey) as Record<string, number>;
    setManualAllocations((state) => {
      try {
        return balanceDraft(state, currentLimits, allocationBudget);
      } catch {
        return state;
      }
    });
  }, [busy, manual, allocationBudget, limitsKey]);
  function editAllocation(jobId: string, value: string) {
    setManualAllocations((state) => {
      try {
        if (allocationBudget !== null) return balanceDraft(state, limits, allocationBudget, jobId, value);
      } catch {}
      return {
        amounts: { ...state.amounts, [jobId]: value },
        editedOrder: [...state.editedOrder.filter((id) => id !== jobId), jobId],
      };
    });
  }
  // Stock each line takes now: its material, and the stock items of a template line.
  const shortage = preview?.data.jobs.reduce((s: Record<string, number>, j) => {
    const next = { ...s };
    if (j.materialId !== null) next[j.materialId] = (next[j.materialId] ?? 0) + j.materialNeeded;
    for (const x of j.templateSnapshot?.stock ?? [])
      next[x.materialId] = Math.round(((next[x.materialId] ?? 0) + x.quantity) * 1000) / 1000;
    return next;
  }, {});
  const [reviewQuote, setReviewQuote] = useState(false);
  const canQuote = renderQuote && !paymentOnly && !initialCheckout && !fromQuotation;
  if (reviewQuote && canQuote) {
    const anonymous = customer?.name === WALK_IN_NAME && customer.phone === WALK_IN_PHONE;
    return renderQuote(
      {
        customerId: anonymous ? '' : (customer?.id ?? ''),
        customerName: anonymous ? '' : (customer?.name ?? query.trim()),
        customerPhone: anonymous ? '' : (customer?.phone ?? ''),
        priceList: saleList,
        orderDiscount,
        lines: lines.map((line) => ({
          id: line.id,
          serviceId: line.serviceId,
          description: line.description,
          quantity: line.quantity,
          width: line.width,
          height: line.height,
          discountDraft: line.discountDraft ?? noDiscount(),
          priceText: line.priceText,
          templateInputs: line.templateInputs,
          templateSnapshot: line.templateSnapshot,
          customTemplate: line.customTemplate,
        })),
      },
      () => setReviewQuote(false),
    );
  }
  const blockShort = jobSettings.stockBelowZero === 'block';
  const short = shortage
    ? working.materials.filter((m) => (shortage[m.id] ?? 0) > 0 && m.available - shortage[m.id] < 0)
    : [];
  return (
    <>
      <Modal
        title={initialCheckout ? 'Review pending checkout' : paymentOnly ? 'Receive payment' : w('Add job')}
        wide
        busy={busy}
        onClose={onClose}
        footer={
          <DialogActions
            form={formId}
            busy={busy}
            disabled={blockShort && short.length > 0}
            onCancel={onClose}
            extra={
              <>
                {onHold && !initialCheckout && !paymentOnly && lines.some((l) => l.serviceId) && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => {
                      const data: HeldCheckout = {
                        lines,
                        customerId,
                        query,
                        newCustomer,
                        orderDiscount,
                        termsAndConditions,
                        ...(saleList ? { priceList: saleList } : {}),
                        ...(fromQuotation ? { fromQuotation } : {}),
                      };
                      onHold({
                        id: held?.id ?? String(crypto.randomUUID()),
                        kind: 'checkout',
                        heldAt: new Date().toISOString(),
                        heldBy: actor.label,
                        customerName: query.trim(),
                        items: lines.filter((l) => l.serviceId).map((l) => l.description || 'Item'),
                        total: cartTotal,
                        data,
                      });
                    }}
                  >
                    <Icon name="pause" /> Hold sale
                  </button>
                )}
                {canQuote && (
                  <button
                    type="button"
                    className="secondary order-quote-action"
                    disabled={busy || !lines.some((line) => line.serviceId)}
                    onClick={() => setReviewQuote(true)}
                  >
                    <Icon name="quote" /> Save as quote
                  </button>
                )}
              </>
            }
            summary={
              !paymentOnly && (
                <>
                  <small>Total</small>
                  <strong>{cartTotal === null ? '—' : currency(cartTotal)}</strong>
                </>
              )
            }
          >
            Complete checkout
          </DialogActions>
        }
      >
        {initialCheckout && (
          <p className="notice">
            This checkout is already saved on this device. Keep the money received as originally collected; do
            not collect it again. Review updated prices, wallet credit and allocations before confirming. An
            earlier pending receipt will be replaced.
          </p>
        )}
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        {stockCountChanged && (
          <div className="notice notice-warning">
            <strong>A newer stock count affects this checkout.</strong>
            <p>
              {w(
                'Confirm whether these jobs were included in the physical count. Select the jobs whose material usage was already included in the physical count. Their sales and payments will be saved without deducting stock twice. Unselected jobs deduct stock normally.',
              )}
            </p>
            {countedReviewJobs.map((job) => (
              <label className="check-label" key={job.id}>
                <input
                  type="checkbox"
                  checked={countedMaterialJobs.includes(job.id)}
                  onChange={(e) =>
                    setCountedMaterialJobs((current) =>
                      e.target.checked ? [...current, job.id] : current.filter((id) => id !== job.id),
                    )
                  }
                />
                Already included in physical count: {job.description}
              </label>
            ))}
            <label className="check-label">
              <input
                type="checkbox"
                checked={stockReviewConfirmed}
                onChange={(e) => setStockReviewConfirmed(e.target.checked)}
              />
              {w('I have reviewed the stock count and the material deduction.')}
            </label>
          </div>
        )}
        <form
          id={formId}
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setError('');
            try {
              if (stockCountChanged && !stockReviewConfirmed)
                throw Error('Confirm the stock-count review before saving.');
              if (!preview) {
                if (!customer) document.getElementById('checkout-customer-input')?.focus();
                throw Error(previewError || 'Select a customer.');
              }
              if (walkInShort) throw Error(walkInShortMessage);
              const event = prepareCheckout(
                ledger,
                {
                  customerId,
                  termsAndConditions,
                  newCustomer,
                  lines: cartLines,
                  countedMaterialJobs,
                  orderDiscount: discountSpec(orderDiscount),
                  discountPolicy,
                  cashReceived: money(cash || '0'),
                  useWallet,
                  override: manual
                    ? Object.entries(allocations)
                        .filter(([, n]) => money(n || '0') > 0)
                        .map(([jobId, n]) => ({ jobId, amount: money(n) }))
                    : null,
                  method: payMethod,
                  methodLabel: payLabel,
                  accountId: parts?.length
                    ? (defaultMoneyAccount(ledger, payLabel) ?? undefined)
                    : selectedAccount,
                  ...(splitRows ? { splits: splitParts(ledger, splitRows, paymentMethods) } : {}),
                  paidOn,
                  reference,
                  ...(fromQuotation ? { quotationId: fromQuotation.quotationId } : {}),
                },
                actor,
                String(crypto.randomUUID()),
                initialCheckout?.createdAt ?? new Date().toISOString(),
              ) as CheckoutEvent;
              const record = await onSave(event);
              onClose();
              onReceipt(record);
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : String(cause));
            }
          }}
        >
          <fieldset disabled={busy}>
            {fromQuotation && (
              <div className="notice" role="status">
                <strong>From quotation {fromQuotation.reference}.</strong>{' '}
                {fromQuotation.customerId
                  ? 'Check the details, take any payment and complete checkout.'
                  : `${customerInfo(fromQuotation.customerName)}${fromQuotation.customerPhone ? ` (${customerInfo(fromQuotation.customerPhone)})` : ''} is not a saved customer yet: choose them or use Add new customer.`}
                {fromQuotation.changes.length > 0 && (
                  <>
                    {' '}
                    Prices are charged at today's rates. Changed since the quote:
                    <ul>
                      {fromQuotation.changes.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
            <h3>Customer</h3>
            {clash && !customer && offlineCustomer.event && (
              <div className="notice notice-warning" role="alert">
                <strong>
                  The customer added offline ({customerInfo(offlineCustomer.event.data.name)}
                  {offlineCustomer.event.data.phone
                    ? `, ${customerInfo(offlineCustomer.event.data.phone)}`
                    : ''}
                  ) cannot be created.
                </strong>
                <p>{clash.message}</p>
                <p>
                  Choose the existing customer if it is the same person, or add the customer again with a
                  different phone number.
                </p>
                {clash.owner && !clash.owner.archived && (
                  <button type="button" onClick={() => choose(clash.owner!.id, clash.owner!.name)}>
                    <Icon name="customers" /> Use {customerInfo(clash.owner.name)}
                  </button>
                )}
              </div>
            )}
            <section className="checkout-customer" data-selected={!!customer} aria-label="Customer">
              <div id="checkout-customer-fields">
                {' '}
                <div
                  className="customer-picker"
                  onBlur={(event) => {
                    if (completion && !(event.relatedTarget instanceof HTMLButtonElement)) {
                      choose(completion.id, completion.name);
                      return;
                    }
                    // iOS Safari blurs the field before the tapped suggestion's click arrives, and
                    // reports no relatedTarget; close a moment later unless focus stayed inside.
                    const picker = event.currentTarget;
                    if (picker.contains(event.relatedTarget as Node | null)) return;
                    setTimeout(() => {
                      if (!picker.contains(document.activeElement)) setSuggest(false);
                    }, 200);
                  }}
                >
                  <label>
                    Customer name or phone
                    <input
                      id="checkout-customer-input"
                      ref={customerInput}
                      role="combobox"
                      aria-expanded={suggest}
                      aria-controls="customer-matches"
                      aria-autocomplete="both"
                      aria-activedescendant={
                        suggest && matches[active] ? `customer-option-${active}` : undefined
                      }
                      value={completion ? query + completion.name.slice(query.length) : query}
                      autoComplete="off"
                      // Entering the box highlights the name shown (Walk-in customer), so typing replaces it.
                      onFocus={selectOnFocus}
                      onMouseUp={keepSelectionOnEntry}
                      onChange={(e) => {
                        endEntry();
                        const inputEvent = e.nativeEvent as InputEvent;
                        setAppendName(
                          !inputEvent.isComposing &&
                            !inputEvent.inputType?.startsWith('delete') &&
                            e.target.selectionStart === e.target.value.length,
                        );
                        setQuery(e.target.value);
                        setCustomerId('');
                        setSuggest(!!e.target.value.trim());
                        setActive(0);
                        setManual(false);
                        setManualAllocations({ amounts: {}, editedOrder: [] });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowDown' && suggest) {
                          e.preventDefault();
                          setActive((n) => Math.min(n + 1, matches.length - 1));
                        } else if (e.key === 'ArrowUp' && suggest) {
                          e.preventDefault();
                          setActive((n) => Math.max(0, n - 1));
                        } else if (e.key === 'Enter' && suggest && matches[active]) {
                          e.preventDefault();
                          choose(matches[active].id, matches[active].name);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setSuggest(false);
                        }
                      }}
                    />
                  </label>
                  {suggest && (
                    <div
                      id="customer-matches"
                      ref={suggestions}
                      role="listbox"
                      aria-label="Customer suggestions"
                    >
                      {matches.map((c, index) => (
                        <button
                          key={c.id}
                          id={`customer-option-${index}`}
                          type="button"
                          role="option"
                          tabIndex={-1}
                          aria-selected={index === active}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => choose(c.id, c.name)}
                        >
                          <strong>{customerInfo(c.name)}</strong>{' '}
                          <span>{customerInfo(c.phone || 'No phone recorded')}</span>
                        </button>
                      ))}
                      {!matches.length && <p>No matching customer.</p>}
                    </div>
                  )}
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setSuggest(false);
                      setAddingCustomer(true);
                    }}
                  >
                    <Icon name="add" /> Add new customer
                  </button>
                </div>
                {customer && (
                  <p className="muted">
                    {customerInfo(customer.phone)} · Wallet: {currency(walletBalance(working, customer.id))}
                  </p>
                )}
                <PriceListPick
                  value={saleList}
                  customerList={customerList(customer)}
                  onChange={setSaleList}
                />
              </div>
            </section>
            {!paymentOnly && (
              <details className="order-details">
                <summary>
                  <span>{w('Order details')}</span>
                  <span className="muted">
                    {orderFields.source}
                    {orderFields.sourceNote ? ` · ${orderFields.sourceNote}` : ''} · Deadline:{' '}
                    {deadlineLabel(orderFields.dueAt)}
                  </span>
                </summary>
                <p className="muted">
                  {w(
                    'Set once for the whole order. Each job follows these unless you give it its own under More options.',
                  )}
                </p>
                <div className="form-grid">
                  <label>
                    Received through
                    <SearchSelect
                      label="Order received through"
                      value={orderFields.source}
                      onChange={(next) => setOrderField('source', next)}
                      options={[...new Set([...jobSources, orderFields.source])].map((s) => ({
                        value: s,
                        label: s,
                      }))}
                    />
                  </label>
                  <label>
                    Deadline
                    <input
                      type="datetime-local"
                      aria-label="Order deadline"
                      value={toLocalInput(orderFields.dueAt)}
                      onChange={(e) => setOrderField('dueAt', fromLocalInput(e.target.value))}
                    />
                    <small>
                      {orderFields.dueAt ? 'Clear it for no deadline. ' : 'No deadline. '}
                      Business default: {durationLabel(jobSettings.defaultDuration).toLowerCase()}.
                    </small>
                  </label>
                  <label>
                    Source details
                    <input
                      aria-label="Order source details"
                      maxLength={200}
                      placeholder="Optional sender, device or reference"
                      value={orderFields.sourceNote}
                      onChange={(e) => setOrderField('sourceNote', e.target.value)}
                    />
                  </label>
                </div>
              </details>
            )}
            {!paymentOnly && (
              <>
                <h3>{w('Jobs in this checkout')}</h3>
                {lines.map((item, index) => {
                  const template =
                    item.customTemplate ?? working.pricing?.templates.find((t) => t.id === item.serviceId);
                  const service = working.services.find((s) => s.id === item.serviceId),
                    material = serviceMaterial(working, service);
                  const quote = quotedLines[index];
                  const templateCheck = template
                    ? tryTemplate(working, template, item.templateInputs ?? {}, item.quantity)
                    : null;
                  const rate = partnerRate(working, customerId, item.serviceId, quote?.templateSnapshot);
                  const quantityVariable = template?.variables.find((v) => v.key === 'quantity');
                  return (
                    <section className="cart-line" key={item.id}>
                      <div className="cart-line-title">
                        <strong>
                          {w('Job')} {index + 1}
                          {service?.shelfItem && <span className="badge paid">Shelf</span>}
                        </strong>
                        {lines.length > 1 && (
                          <button
                            type="button"
                            className="text-button danger-text"
                            onClick={() => setLines((v) => v.filter((j) => j.id !== item.id))}
                          >
                            <Icon name="close" /> {w('Remove job')}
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
                              ...(working.pricing?.enabled && customAccess.canBuild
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
                              ...(working.pricing?.enabled
                                ? working.pricing.templates
                                    .filter((t) => !t.archived)
                                    .map((t) => ({
                                      value: t.id,
                                      label: `${t.name} — Template`,
                                      group: 'Pricing templates',
                                    }))
                                : []),
                              ...checkoutServices(working).map((s) => {
                                const fixed = partnerRate(working, customerId, s.id);
                                return {
                                  value: s.id,
                                  label: fixed
                                    ? `${s.description} — ${currency(fixed.price)} · Partner price`
                                    : s.customPrice
                                      ? `${s.description} — price entered at sale`
                                      : maskAmounts(
                                          `${s.description} — ${currency(s.price)}${s.packPrices?.length ? ` · ${packList(s.packPrices)}` : ''}${s.priceTiers?.length ? ` · ${tierList(s.price, s.priceTiers)}` : ''}`,
                                        ),
                                  group: working.pricing?.enabled ? w('Services') : undefined,
                                };
                              }),
                            ]}
                            onChange={(next) => {
                              if (next === CUSTOM_PRICE) return setCustomFor(item.id);
                              if (next === item.customTemplate?.id) return;
                              const chosenTemplate = working.pricing?.templates.find((t) => t.id === next);
                              // Templates and shelf items fill in their name as the description; staff can
                              // change it. A filled-in name follows the item when another is chosen.
                              const autoOf = (id: string) => {
                                const t = working.pricing?.templates.find((x) => x.id === id);
                                if (t) return t.name;
                                const s = working.services.find((x) => x.id === id);
                                return s?.shelfItem ? s.description.slice(0, 500) : '';
                              };
                              setLines((items) =>
                                items.map((line) =>
                                  line.id === item.id
                                    ? {
                                        ...line,
                                        serviceId: next,
                                        ...workflowLine(next),
                                        customTemplate: undefined,
                                        templateSnapshot: undefined,
                                        templateInputs: chosenTemplate
                                          ? templateDefaults(chosenTemplate)
                                          : undefined,
                                        templateStockIds: chosenTemplate ? {} : undefined,
                                        // A custom-price service starts at its suggested price.
                                        priceText: working.services.find((x) => x.id === next)?.customPrice
                                          ? (
                                              (working.services.find((x) => x.id === next)?.price ?? 0) / 100
                                            ).toFixed(2)
                                          : undefined,
                                        description: nextDescription(
                                          line.description,
                                          autoOf(line.serviceId),
                                          autoOf(next),
                                        ),
                                        ...(chosenTemplate
                                          ? {
                                              quantity: String(
                                                chosenTemplate.variables.find((v) => v.key === 'quantity')
                                                  ?.default ?? 1,
                                              ),
                                            }
                                          : {}),
                                      }
                                    : line,
                                ),
                              );
                            }}
                          />
                        </label>
                        {jobSettings.descriptionMode !== 'hidden' && (
                          <label>
                            {w('Job description')}
                            {jobSettings.descriptionMode === 'optional' ? ' (optional)' : ''}
                            <input
                              required={jobSettings.descriptionMode === 'required'}
                              maxLength={500}
                              value={item.description}
                              onChange={(e) => editLine(item.id, 'description', e.target.value)}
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
                            onChange={(e) => editLine(item.id, 'quantity', e.target.value)}
                          />
                          {templateCheck?.field === 'quantity' && (
                            <small className="danger-text" role="alert">
                              {templateCheck.error}
                            </small>
                          )}
                          {!template && belowMinimum(service, item.quantity) && (
                            <small className={minOrderRule() === 'block' ? 'danger-text' : 'stock-near-text'}>
                              {belowMinimum(service, item.quantity)}
                            </small>
                          )}
                          {!template && !rate && saleList && (
                            <ListNote service={service} list={saleList} quantity={item.quantity} />
                          )}
                        </label>
                        {rate && (
                          <p className="muted">
                            Partner price · {currency(rate.price)} per{' '}
                            {material?.requireSize ? material.measurementUnit : 'item'}
                          </p>
                        )}
                        {service?.customPrice && !rate && (
                          <label>
                            Price per item (₦)
                            <CurrencyInput
                              aria-label="Price per item (₦)"
                              value={item.priceText ?? ''}
                              required
                              onValueChange={(value) =>
                                setLines((items) =>
                                  items.map((l) => (l.id === item.id ? { ...l, priceText: value } : l)),
                                )
                              }
                            />
                          </label>
                        )}
                        {item.customTemplate && (
                          <CustomPriceLine
                            template={item.customTemplate}
                            onEdit={() => setCustomFor(item.id)}
                          />
                        )}
                        {customFor === item.id && (
                          <CustomPriceDialog
                            ledger={working}
                            editing={item.customTemplate}
                            onUse={(t) => useCustom(item.id, t)}
                            onClose={() => setCustomFor(null)}
                          />
                        )}
                        {template && (
                          <TemplateInputs
                            template={template}
                            ledger={working}
                            errorField={templateCheck?.field}
                            error={templateCheck?.error}
                            value={item.templateInputs ?? {}}
                            onChange={(value) =>
                              setLines((items) =>
                                items.map((l) => (l.id === item.id ? { ...l, templateInputs: value } : l)),
                              )
                            }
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
                                max="1000000"
                                required
                                value={item.width}
                                onChange={(e) => editLine(item.id, 'width', e.target.value)}
                              />
                            </label>
                            <label>
                              Height
                              <input
                                type="number"
                                min="0.001"
                                step="0.001"
                                max="1000000"
                                required
                                value={item.height}
                                onChange={(e) => editLine(item.id, 'height', e.target.value)}
                              />
                            </label>
                          </>
                        )}
                        {service?.production?.partnerOf &&
                          customerId &&
                          service.production.partnerOf !== customerId && (
                            <PartnerOverride
                              partner={
                                customerInfo(
                                  ledger.customers.find((c) => c.id === service.production?.partnerOf)?.name,
                                ) ?? 'a partner'
                              }
                              allowed={discountPolicy.canFlat}
                              value={item.partnerOverride ?? ''}
                              onChange={(partnerOverride) =>
                                setLines((items) =>
                                  items.map((l) =>
                                    l.id === item.id
                                      ? { ...l, partnerOverride: partnerOverride || undefined }
                                      : l,
                                  ),
                                )
                              }
                            />
                          )}
                        {service?.production?.partnerOf &&
                          (() => {
                            const split = partnerSplit(partnerItem(ledger, service.id), item.quantity);
                            return (
                              <p className="muted" role="status">
                                Partner item: {split.fromStock} ready in stock · {split.toMake} to make
                                {split.made > split.toMake
                                  ? ` (a batch of ${split.made}: ${split.made - split.toMake} go back into stock)`
                                  : ''}
                                .
                              </p>
                            );
                          })()}
                      </div>
                      {(() => {
                        const own = (key: OrderField) => ownsField(item, key, orderFields);
                        const tags = [
                          ...(own('source') ? [`Received through: ${item.source}`] : []),
                          ...(own('sourceNote') && item.sourceNote ? [`Source: ${item.sourceNote}`] : []),
                          ...(!service?.shelfItem && own('dueAt')
                            ? [`Deadline: ${deadlineLabel(item.dueAt ?? '')}`]
                            : []),
                          ...(item.discountDraft?.kind ? [w('Job discount')] : []),
                          ...(item.steps ? [w('Own steps')] : []),
                        ];
                        const follow = (key: OrderField) =>
                          own(key) && (
                            <button
                              type="button"
                              className="text-button"
                              onClick={() => setOwnField(item.id, key, '', true)}
                            >
                              Use the order's
                            </button>
                          );
                        return (
                          <details className="line-more">
                            <summary>
                              <span>More options</span>
                              {tags.map((tag) => (
                                <span key={tag} className="badge line-own">
                                  {tag} (own)
                                </span>
                              ))}
                            </summary>
                            <div className="form-grid">
                              <label>
                                {w('Job received through')}
                                <SearchSelect
                                  label={w('Job received through')}
                                  value={item.source}
                                  onChange={(next) => setOwnField(item.id, 'source', next)}
                                  options={[...new Set([...jobSources, item.source])].map((s) => ({
                                    value: s,
                                    label: s,
                                  }))}
                                />
                                {follow('source')}
                              </label>
                              <label>
                                Source details
                                <input
                                  maxLength={200}
                                  placeholder="Optional sender, device or reference"
                                  value={item.sourceNote}
                                  onChange={(e) => setOwnField(item.id, 'sourceNote', e.target.value)}
                                />
                                {follow('sourceNote')}
                              </label>
                              {!service?.shelfItem && (
                                <label>
                                  Deadline
                                  <input
                                    type="datetime-local"
                                    aria-label="Deadline"
                                    value={toLocalInput(item.dueAt ?? '')}
                                    onChange={(e) =>
                                      setOwnField(item.id, 'dueAt', fromLocalInput(e.target.value))
                                    }
                                  />
                                  <small>
                                    {item.dueAt ? 'Clear it for no deadline. ' : 'No deadline. '}
                                    Business default:{' '}
                                    {durationLabel(jobSettings.defaultDuration).toLowerCase()}.
                                  </small>
                                  {follow('dueAt')}
                                </label>
                              )}
                              {!service?.shelfItem &&
                                team?.on &&
                                team.actor.level >= team.settings.assignRank && (
                                  <AssignDraftButton
                                    stages={toLine(item).workflow ?? options.jobStages}
                                    value={assignDraft(item.assignTo)}
                                    vendors={item.assignVendors}
                                    onChange={(next, vendors) =>
                                      setLines((items) =>
                                        items.map((l) =>
                                          l.id === item.id
                                            ? { ...l, assignTo: next, assignVendors: vendors }
                                            : l,
                                        ),
                                      )
                                    }
                                  />
                                )}
                            </div>
                            {!service?.shelfItem && (
                              <div className="job-steps">
                                <span>
                                  {w('Steps')}:{' '}
                                  {(item.steps
                                    ? stepsWorkflow(item.steps).stages
                                    : (item.workflow ?? options.jobStages)
                                  )
                                    .map((s) => stage(s))
                                    .join(' → ')}
                                </span>
                                {canChooseWorkflow && (
                                  <button
                                    type="button"
                                    className="text-button"
                                    data-opens-dialog
                                    onClick={() => setStepsFor(item.id)}
                                  >
                                    <Icon name="edit" /> Edit steps
                                  </button>
                                )}
                                {canChooseWorkflow && stepsFor === item.id && (
                                  <StepsDialog
                                    title={`${w('Job')} ${index + 1} steps`}
                                    steps={
                                      item.steps ??
                                      stagesToSteps(item.workflow ?? options.jobStages, item.stageHours)
                                    }
                                    copyFrom={options.workflows ?? []}
                                    onSave={(steps) =>
                                      setLines((items) =>
                                        items.map((l) => (l.id === item.id ? { ...l, steps } : l)),
                                      )
                                    }
                                    onClose={() => setStepsFor(null)}
                                  />
                                )}
                              </div>
                            )}
                            {(discountPolicy.maxPercent > 0 || item.discountDraft?.kind) && (
                              <DiscountFields
                                label={w('Job discount')}
                                value={item.discountDraft ?? noDiscount()}
                                allowFlat={discountPolicy.canFlat}
                                maxPercent={discountPolicy.maxPercent}
                                onChange={(value) =>
                                  setLines((items) =>
                                    items.map((line) =>
                                      line.id === item.id ? { ...line, discountDraft: value } : line,
                                    ),
                                  )
                                }
                              />
                            )}
                          </details>
                        );
                      })()}
                      {!service?.shelfItem && (
                        <TightDeadline
                          line={toLine(item)}
                          jobStages={options.jobStages}
                          stageHours={options.stageHours}
                        />
                      )}
                      {!orderDiscount.kind && (
                        <TemplateDiscountWarning
                          jobs={priced?.jobs.filter((j) => j.id === item.id) ?? []}
                          allowed={discountPolicy.canFlat}
                        />
                      )}
                      {quote && (
                        <p>
                          {quote.templateSnapshot
                            ? [
                                w('Template'),
                                ...(quote.templateSnapshot.stock.length
                                  ? [
                                      `Stock: ${quote.templateSnapshot.stock.map((s: { quantity: number; unit: string; name: string }) => `${s.quantity} ${s.unit} ${s.name}`).join(', ')}`,
                                    ]
                                  : quote.templateSnapshot.choices
                                    ? []
                                    : [w('No stock deduction')]),
                                ...(quote.templateSnapshot.choices ?? []).map(
                                  (c: { name: string; work: number; unit: string }) =>
                                    `${c.name}: ${c.work} ${c.unit}, ${w('material confirmed in production')}`,
                                ),
                              ].join(' · ')
                            : quote.materialChoice
                              ? `${w('Material')}: ${quote.materialChoice.options
                                  .map(
                                    (id: string) => working.materials.find((m) => m.id === id)?.name ?? '?',
                                  )
                                  .join(
                                    ' / ',
                                  )} · ${quote.materialChoice.work} ${quote.measurementUnit} · ${w('confirmed when the job leaves')} ${stage(quote.materialChoice.confirmStage)}`
                              : quote.materialId === null
                                ? w('No material · No stock deduction')
                                : `${w('Material')}: ${material?.name} · Usage: ${quote.materialNeeded} ${quote.measurementUnit}`}
                          {service?.shelfItem ? ' · Collected when sold' : ''} ·{' '}
                          <strong>{currency(quote.amount)}</strong>
                          {quote.lineDiscount > 0 && (
                            <small>
                              {' '}
                              (price {currency(quote.grossAmount)}, discount −{currency(quote.lineDiscount)})
                            </small>
                          )}
                          {!rate && service?.priceTiers?.length ? (
                            <small>
                              {' '}
                              {quote.quantity} × {currency(quote.unitPrice)} (range price:{' '}
                              {maskAmounts(tierList(service.price, service.priceTiers))})
                            </small>
                          ) : null}
                          {!rate && service?.packPrices?.length && !quote.requireSize ? (
                            <small>
                              {maskAmounts(
                                packSummary(service.price, service.packPrices, quote.quantity) ||
                                  `Pack prices: ${packList(service.packPrices)}`,
                              )}
                            </small>
                          ) : null}
                        </p>
                      )}
                      {template && (
                        <TemplateEstimate
                          ledger={working}
                          template={template}
                          inputs={item.templateInputs ?? {}}
                          quantity={item.quantity}
                          amount={priced?.jobs[index]?.amount ?? quote?.amount}
                          unitPrice={rate?.price}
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
                  onClick={() => setLines((v) => [...v, newLine(orderFields)])}
                >
                  <Icon name="add" /> {w('Add another service')}
                </button>
                {(discountPolicy.canFlat || orderDiscount.kind) && lines.length > 0 && (
                  <DiscountFields
                    label="Order discount"
                    value={orderDiscount}
                    allowFlat={discountPolicy.canFlat}
                    maxPercent={discountPolicy.maxPercent}
                    onChange={setOrderDiscount}
                  />
                )}
                {!!orderDiscount.kind && (
                  <TemplateDiscountWarning jobs={priced?.jobs ?? []} allowed={discountPolicy.canFlat} />
                )}
                <p className="cart-total" aria-live="polite">
                  {cartTotal !== null && cartGross > cartTotal && (
                    <small>
                      Before discounts {currency(cartGross)} · Discounts −{currency(cartGross - cartTotal)}
                    </small>
                  )}
                  <strong>Total: {cartTotal === null ? '—' : currency(cartTotal)}</strong>
                  {cartTotal === null && (
                    <small>{w('Complete all job details to calculate the total.')}</small>
                  )}
                </p>
              </>
            )}
            <h3>Payment</h3>
            <div className="form-grid">
              <label>
                Money received (₦)
                <CurrencyInput required value={cash} disabled={!!splitRows} onValueChange={setCashOverride} />
                {splitRows && <small>The total of the split.</small>}
              </label>
              <label>
                Payment method
                {money(cash || '0') === 0 && !splitRows ? (
                  // No money taken: wallet credit (if it covers anything) or nothing.
                  <select aria-label="Payment method" disabled value="none">
                    <option value="none">{preview?.data.walletUsed ? 'Wallet' : 'None'}</option>
                  </select>
                ) : (
                  <SearchSelect
                    label="Payment method"
                    value={splitRows ? SPLIT : methodLabel}
                    onChange={(next) => {
                      if (next !== SPLIT) {
                        setSplitRows(null);
                        return setMethodLabel(next);
                      }
                      setSplitRows(startSplit(paymentMethods, methodLabel, cash));
                    }}
                    options={paymentMethods.map((item) => ({
                      value: item.label,
                      label: ('displayLabel' in item && item.displayLabel) || item.label,
                    }))}
                    pinned={
                      !initialCheckout && paymentMethods.length > 1
                        ? [{ value: SPLIT, label: 'Split between methods…' }]
                        : []
                    }
                  />
                )}
              </label>
              <label>
                Payment date
                <input type="date" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
              </label>
              <label>
                Reference / note
                <input maxLength={200} value={reference} onChange={(e) => setReference(e.target.value)} />
              </label>
            </div>
            {originalSplit && (
              <p className={splitChanged ? 'notice' : 'muted'} role={splitChanged ? 'status' : undefined}>
                Sold as a split:{' '}
                {originalSplit.map((r) => `${r.methodLabel} ${currency(money(r.amount))}`).join(' · ')}.
                {splitChanged
                  ? ' You are changing how it was paid: check with the cashier before saving.'
                  : ''}
              </p>
            )}
            {splitRows && (
              <SplitPayment
                rows={splitRows}
                methods={paymentMethods}
                onChange={setSplitRows}
                onCancel={() => {
                  setCashOverride(cash);
                  setSplitRows(null);
                }}
              />
            )}
            <details>
              <summary>Terms &amp; conditions</summary>
              <label>
                Terms for this sales document
                <textarea
                  maxLength={5000}
                  aria-label="Terms for this sales document"
                  value={termsAndConditions}
                  onChange={(e) => setTermsAndConditions(e.target.value)}
                />
              </label>
              <DefaultTermsButton
                value={termsAndConditions}
                defaults={defaultTerms}
                kind="invoice / sales document"
                onUse={setTermsAndConditions}
              />
            </details>
            {!initialCheckout && recommended !== null && (
              <div className="payment-recommendation">
                <p>
                  Recommended payment: <strong>{currency(recommended)}</strong>
                  <small>
                    {w('New jobs')} {currency(cartTotal ?? 0)} + previous unpaid balance{' '}
                    {currency(previousBalance)} − wallet credit{' '}
                    {currency(Math.min(Math.max(0, availableWallet), (cartTotal ?? 0) + previousBalance))}
                  </small>
                </p>
                {!splitRows && (cashOverride !== null || jobSettings.paymentPrefill === 'zero') && (
                  <button
                    type="button"
                    className="secondary"
                    // Following the recommendation keeps it in step with cart changes.
                    onClick={() =>
                      setCashOverride(
                        jobSettings.paymentPrefill === 'zero' ? (recommended / 100).toFixed(2) : null,
                      )
                    }
                  >
                    <Icon name="calculator" /> Use recommended amount
                  </button>
                )}
              </div>
            )}
            <label className="check-label">
              <input type="checkbox" checked={useWallet} onChange={(e) => setUseWallet(e.target.checked)} />{' '}
              Use available wallet credit when needed
            </label>
            <div className="allocation-heading">
              <h3>{w('Job allocations')}</h3>
              <button
                type="button"
                className="secondary"
                onClick={() => (manual ? setManual(false) : override())}
              >
                <Icon name="edit" /> {manual ? 'Use automatic allocation' : 'Override allocation'}
              </button>
            </div>
            <p className="muted">
              {manual
                ? w(
                    'Your latest edit takes priority. When allocations exceed the available money, earlier-edited allocations reduce first. Each allocation stays within the job’s outstanding balance.',
                  )
                : w('Automatic allocation pays the oldest unpaid jobs first, including earlier orders.')}
            </p>
            {manual && allocationBudget !== null && (
              <p className="muted">
                Available to allocate:{' '}
                {currency(
                  Math.min(
                    allocationBudget,
                    Object.values(limits).reduce((sum, n) => sum + n, 0),
                  ),
                )}
              </p>
            )}
            {outstanding.map((job: { id: string; description: string; service: string }) => (
              <div className="allocation" key={job.id}>
                <span className="allocation-job">
                  <strong className="allocation-service">{job.service}</strong>
                  <small>Outstanding: {currency(jobBalance(paymentLedger, job).outstanding)}</small>
                  <small className="allocation-description" title={job.description}>
                    {job.description}
                  </small>
                  <small>
                    {w('Job')} #{job.id.slice(0, 8).toUpperCase()}
                  </small>
                </span>
                {manual ? (
                  <CurrencyInput
                    aria-label={`Allocate to ${job.service}: ${job.description} (${w('Job')} ${job.id.slice(0, 8).toUpperCase()})`}
                    max={jobBalance(paymentLedger, job).outstanding / 100}
                    value={allocations[job.id] ?? ''}
                    onValueChange={(value) => editAllocation(job.id, value)}
                  />
                ) : (
                  <strong>
                    {currency(preview?.data.allocations.find((a) => a.jobId === job.id)?.amount ?? 0)}
                  </strong>
                )}
              </div>
            ))}
            {preview && (
              <div className="checkout-summary">
                <p>
                  {w('New jobs')} <strong>{currency(preview.data.total)}</strong>
                </p>
                <p>
                  Wallet used <strong>{currency(preview.data.walletUsed)}</strong>
                </p>
                <p>
                  Added to wallet <strong>{currency(preview.data.walletAdded)}</strong>
                </p>
                <p>
                  Wallet after checkout <strong>{currency(preview.data.walletAfter)}</strong>
                </p>
                <p>
                  Customer outstanding <strong>{currency(preview.data.outstandingAfter)}</strong>
                </p>
              </div>
            )}
            {preview && customer && preview.data.outstandingAfter > customer.creditLimit && (
              <p className="notice notice-warning" role="status">
                Credit limit exceeded by {currency(preview.data.outstandingAfter - customer.creditLimit)}. You
                can still save this order.
              </p>
            )}
            {short.map((m) =>
              blockShort ? (
                <p className="notice notice-error" role="alert" key={m.id}>
                  {notEnoughStock(m, m.available, shortage![m.id])}
                </p>
              ) : (
                <p className="notice notice-warning" role="status" key={m.id}>
                  Stock warning: {m.name} will have{' '}
                  {Math.round((m.available - shortage![m.id]) * 1000) / 1000} {m.measurementUnit}. Saving is
                  allowed; later restocking adds to this balance.
                </p>
              ),
            )}
            {previewError && customer && <p className="muted">{previewError}</p>}
            {walkInShort && (
              <p className="notice notice-warning" role="status">
                {walkInShortMessage}
              </p>
            )}
          </fieldset>
        </form>
      </Modal>
      {addingCustomer && (
        <CustomerEditor
          // From a quotation for someone not saved yet: their name and phone are filled in (the name
          // as typed in the customer box, when it was changed).
          prefill={
            customerId
              ? undefined
              : {
                  name: query.trim() || fromQuotation?.customerName,
                  phone:
                    fromQuotation && (!query.trim() || query.trim() === fromQuotation.customerName.trim())
                      ? fromQuotation.customerPhone
                      : undefined,
                }
          }
          customers={working.customers}
          actor={actor}
          busy={busy}
          onClose={() => setAddingCustomer(false)}
          onSave={async (event) => {
            if (event.kind !== 'customer.created') throw Error('Add a new customer.');
            setNewCustomer(event);
            choose(event.data.id, event.data.name!);
          }}
        />
      )}
    </>
  );
}

/** A partner's item for another customer: refused, unless an Admin or higher gives a reason. */
function PartnerOverride({
  partner,
  allowed,
  value,
  onChange,
}: {
  partner: string;
  allowed: boolean;
  value: string;
  onChange: (reason: string) => void;
}) {
  if (!allowed)
    return (
      <p className="danger-text" role="alert">
        Made for {partner}. Sell it to them, or ask an Admin to sell it to this customer.
      </p>
    );
  return (
    <label>
      Made for {partner}: reason to sell it to this customer
      <input
        aria-label="Reason to sell a partner's item"
        maxLength={200}
        value={value}
        placeholder="Required. Their stock is used first."
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
