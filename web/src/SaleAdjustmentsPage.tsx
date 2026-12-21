import { customerInfo } from './customer-privacy.mjs';
import { walletLeg } from './full-corrections.mjs';
import { currency } from './screen-money';
import {
  CUSTOM_PRICE,
  CustomPriceDialog,
  CustomPriceLine,
  customPriceOption,
  useCustomPrice,
} from './CustomPrice';
import { listedService } from './price-lists.mjs';
import { quoteServiceChange, serviceChangeEvent, isTemplate } from './service-change.mjs';
import { editableInputs } from './pricing-templates.mjs';
import { TemplateInputs } from './TemplateFields';
import Icon from './Icon';
import { useId, useState } from 'react';
import DialogActions from './DialogActions';
import Modal from './Modal';
import JobCorrectionPicker from './JobCorrectionPicker';
import { returnableJobs } from './job-search.mjs';
import CurrencyInput from './CurrencyInput';
import { useFeedbackMessage } from './Feedback';
import { useBusinessOptions } from './BusinessOptionsContext';
import { accountToken, walletBalance } from './checkout.mjs';
import {
  applySaleAdjustment,
  adjustmentLabels,
  cashFirst,
  refundMethods,
  returnableStock,
} from './sale-adjustments.mjs';
import { paymentCorrectionToken, quoteCorrectedJob } from './full-corrections.mjs';
import { choiceUsed, hasMaterialChoice, serviceMaterial } from './material-choice.mjs';
import { customerBalance, money } from './domain.mjs';
import { saleDay, drawerSnapshot } from './my-sales.mjs';
import type { Ledger, Job, PricingTemplate, SupervisedEvent, SaleAdjustment } from './types';
import { useWords } from './Words';
import SearchSelect from './SearchSelect';
export function AdjustmentHistory({ records }: { records: SaleAdjustment[] }) {
  const { w, stage } = useWords();
  return (
    <>
      {[...records]
        .filter((r) => !r.groupId || !records.some((parent) => parent.id === r.groupId))
        .reverse()
        .map((r) => (
          <details className="history-detail" key={r.id}>
            <summary>
              {w(adjustmentLabels[r.action as keyof typeof adjustmentLabels])} ·{' '}
              {new Date(r.changedAt).toLocaleString()} · {r.changedByLabel}
            </summary>
            <p>{r.reason}</p>
            {!r.jobId && (
              <p>
                {r.action === 'sale.refunded'
                  ? `Customer credit given back: ${currency(r.refundAmount ?? 0)} (${r.methodLabel ?? r.method ?? ''}).`
                  : w('A deposit with no job, corrected on the customer’s account.')}
              </p>
            )}
            <p hidden={!r.jobId}>
              Charge: {currency(r.before.amount)} → {currency(r.after.amount)}
              <br />
              Description: {r.before.description} → {r.after.description}
              <br />
              Stage: {stage(r.before.productionStatus ?? 'Added')} →{' '}
              {stage(r.after.productionStatus ?? 'Added')}
            </p>
            <p hidden={!r.jobId}>
              Quantity: {r.before.quantity ?? '—'} → {r.after.quantity ?? '—'}
              <br />
              Size: {r.before.width ?? '—'} × {r.before.height ?? '—'} → {r.after.width ?? '—'} ×{' '}
              {r.after.height ?? '—'}
              <br />
              {w('Service')}: {r.before.service} → {r.after.service}
              <br />
              Material: {r.before.materialId ?? 'None'} → {r.after.materialId ?? 'None'}
            </p>
            {r.stockMode === 'keep' && (
              <p>{w('Recorded material usage was kept; consumed stock was not restored.')}</p>
            )}
            {r.stockChanges?.map((c) => (
              <p key={c.materialId}>
                Stock correction: {c.materialId.slice(0, 8).toUpperCase()} · {c.delta > 0 ? '+' : ''}
                {c.delta}
              </p>
            ))}
            {r.action === 'payment.corrected' && (
              <p>
                Cash effect: {currency(r.cashDelta ?? 0)} ·{' '}
                {r.historicalClosingId
                  ? 'Historical drawer variance; the recorded handover is preserved.'
                  : r.drawerActor
                    ? 'Included in the original cashier’s open drawer.'
                    : 'No original drawer association.'}
              </p>
            )}
            <p>
              Credit released: {currency(r.creditReleased)}
              <br />
              Money refunded: {currency(r.refundAmount)}
              {r.refundAmount > 0 && ` (${r.methodLabel ?? r.method})`}
              <br />
              {w('Usable material returned')}: {r.returnQuantity}
            </p>
            {r.paymentChanges.map((p) => (
              <p key={p.before.id}>
                Payment #{p.before.id.slice(0, 8).toUpperCase()}: {p.before.methodLabel ?? p.before.method}{' '}
                {currency(p.before.amount)} → {p.after.methodLabel ?? p.after.method}{' '}
                {currency(p.after.amount)}; {w('job allocation')}{' '}
                {currency(p.before.allocations.find((a) => a.jobId === r.jobId)?.amount ?? 0)} →{' '}
                {currency(p.after.allocations.find((a) => a.jobId === r.jobId)?.amount ?? 0)}; wallet added{' '}
                {currency(p.before.walletAdded ?? 0)} → {currency(p.after.walletAdded ?? 0)}; reference{' '}
                {p.before.reference || '—'} → {p.after.reference || '—'}
              </p>
            ))}
            <small>Adjustment #{r.id.toUpperCase()}</small>
          </details>
        ))}
    </>
  );
}
export default function SaleAdjustmentsPage({
  ledger,
  recentDays = 7,
  ready,
  busy,
  canSave,
  onAdjust,
  requests,
}: {
  /** Cashiers' correction requests waiting for approval. */
  requests?: import('react').ReactNode;
  recentDays?: number;
  ledger: Ledger;
  ready: boolean;
  busy: boolean;
  canSave: boolean;
  onAdjust: (job: Job) => void;
}) {
  const { w } = useWords();
  const [query, setQuery] = useState(''),
    [jobId, setJobId] = useState(''),
    [returning, setReturning] = useState(false),
    [returnQuery, setReturnQuery] = useState('');
  const returnable = returning ? returnableJobs(ledger, returnQuery, recentDays) : [];
  const records = ledger.saleAdjustments.filter((r) =>
    [
      r.id,
      r.jobId,
      r.before.description,
      ledger.customers.find((c) => c.id === r.customerId)?.name,
      r.reason,
      r.changedByLabel,
      r.action,
    ]
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  return (
    <section className="panel supervisor-page">
      <h2>Corrections, cancellations and refunds</h2>
      <p>
        Original receipts remain available. Changes record the reason, approver and before-and-after values.
      </p>
      <p className="muted">
        {w(
          'Connect and finish syncing before approving an adjustment. To refund money allocated to a job, reduce the charge or cancel the sale first; then return the resulting customer credit.',
        )}
      </p>
      {requests}
      <div className="form-grid">
        <JobCorrectionPicker ledger={ledger} days={recentDays} value={jobId} onChange={setJobId} />
        <button
          disabled={!ready || busy || !canSave || !jobId}
          onClick={() => onAdjust(ledger.jobs.find((j) => j.id === jobId)!)}
        >
          <Icon name="adjustments" /> Adjust selected sale
        </button>
        <button
          className="secondary"
          disabled={!ready || busy || !canSave}
          onClick={() => {
            setReturnQuery('');
            setReturning(true);
          }}
        >
          <Icon name="restore" /> {w('Return items')}
        </button>
      </div>
      {returning && (
        <Modal title={w('Return items')} onClose={() => setReturning(false)}>
          <p className="muted">
            {w('Shelf items sold in the last')} {recentDays} {recentDays === 1 ? 'day' : 'days'}{' '}
            {w('(Business Settings → Corrections). Choose the sale the items came back from.')}
          </p>
          <input
            aria-label={w('Search returnable items')}
            placeholder={w('Search customer or item')}
            value={returnQuery}
            onChange={(e) => setReturnQuery(e.target.value)}
          />
          {returnable.length ? (
            <ul className="return-list">
              {returnable.slice(0, 100).map((j) => (
                <li key={j.id}>
                  <span>
                    <strong>{j.description}</strong>
                    <small className="muted">
                      {customerInfo(ledger.customers.find((c) => c.id === j.customerId)?.name ?? 'Customer')}{' '}
                      · {j.quantity ?? 1} sold · {currency(j.amount)} · {' '}
                      {new Date(j.createdAt).toLocaleDateString('en-GB', {
                        timeZone: 'Africa/Lagos',
                        day: 'numeric',
                        month: 'short',
                      })}{' '}
                      · #{j.id.slice(0, 8).toUpperCase()}
                    </small>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setReturning(false);
                      onAdjust(j);
                    }}
                  >
                    Return
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">{w('No shelf items to return in this window.')}</p>
          )}
        </Modal>
      )}
      <h3>Adjustment history</h3>
      <input
        aria-label="Search sale adjustments"
        placeholder={w('Search customer, job, reason or approver')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {ready ? (
        <>
          <AdjustmentHistory records={records} />
          {!records.length && <p className="empty">No matching adjustments.</p>}
        </>
      ) : (
        <p>Loading adjustments…</p>
      )}
    </section>
  );
}
export function SaleAdjustmentEditor({
  ledger,
  job,
  busy,
  actor,
  onClose,
  onSave,
  request = false,
}: {
  ledger: Ledger;
  job: Job;
  busy: boolean;
  actor: { id: string; label: string };
  onClose: () => void;
  /** Saves one change, or several together (a refund split between methods), all or none. */
  onSave: (event: SupervisedEvent | SupervisedEvent[]) => Promise<void>;
  /** A cashier asking for this correction: it is sent for approval, not applied. */
  request?: boolean;
}) {
  const { w, stage } = useWords();
  const [submitted, setSubmitted] = useState<SupervisedEvent | null>(null);
  const formId = useId();
  const options = useBusinessOptions(),
    methods = options.paymentMethods.filter((m) => m.enabled);
  // A shelf item can be returned: some items (the quantity goes down and their stock goes back) or
  // all of them (the sale is cancelled and its stock goes back). Paid money becomes customer
  // credit, given back with "Refund customer credit".
  const canReturn =
    !!job.shelfItem &&
    !!job.materialId &&
    !job.templateSnapshot &&
    !job.materialChoice &&
    job.productionStatus !== 'Cancelled';
  const [action, setAction] = useState<SupervisedEvent['kind'] | 'items.returned'>(
    job.productionStatus === 'Cancelled' ? 'sale.refunded' : canReturn ? 'items.returned' : 'sale.corrected',
  );
  const [returnCount, setReturnCount] = useState('1'),
    // Return items: keep the money as the customer's credit, or give it back now (a refund saved
    // straight after the return). Requests for approval keep it as credit.
    [giveBack, setGiveBack] = useState(false),
    [refundId] = useState(() => crypto.randomUUID());
  const soldCount = Number(job.quantity ?? 1),
    backCount = Math.min(soldCount, Math.max(0, Math.floor(Number(returnCount)) || 0)),
    isReturn = action === 'items.returned';
  const [amount, setAmount] = useState(String(job.amount / 100)),
    [description, setDescription] = useState(job.description),
    [reason, setReason] = useState(''),
    [returned, setReturned] = useState('0'),
    [refund, setRefund] = useState(''),
    [method, setMethod] = useState(methods[0]?.label ?? ''),
    [error, setError] = useFeedbackMessage('error');
  const [serviceId, setServiceId] = useState(job.serviceId ?? ''),
    [materialId, setMaterialId] = useState(job.materialId ?? ''),
    [quantity, setQuantity] = useState(String(job.quantity ?? 1)),
    [width, setWidth] = useState(String(job.width ?? 1)),
    [height, setHeight] = useState(String(job.height ?? 1)),
    [unitPrice, setUnitPrice] = useState(
      String(
        (job.unitPrice ??
          job.amount / ((job.quantity ?? 1) * (job.requireSize ? (job.width ?? 1) * (job.height ?? 1) : 1))) /
          100,
      ),
    ),
    [stockMode, setStockMode] = useState(''),
    // A pricing template on either side: its inputs (service-change.mjs).
    [templateInputs, setTemplateInputs] = useState<Record<string, number | string>>(() =>
      job.templateSnapshot ? editableInputs(job.templateSnapshot) : {},
    );
  // Custom (build a price): a one-time template for this job, built here or kept from the sale.
  const customAccess = useCustomPrice();
  const [custom, setCustom] = useState<PricingTemplate | null>(() =>
    job.templateSnapshot?.template.custom ? job.templateSnapshot.template : null,
  );
  const [building, setBuilding] = useState(false);
  const onCustom = !!custom && serviceId === custom.id;
  const toTemplate = onCustom || isTemplate(ledger, serviceId),
    templateChange = !!job.templateSnapshot || toTemplate,
    chosenTemplate = onCustom
      ? custom
      : toTemplate
        ? ledger.pricing?.templates.find((t) => t.id === serviceId)
        : undefined;
  const effective: SupervisedEvent['kind'] = isReturn
    ? backCount >= soldCount
      ? 'sale.cancelled'
      : 'sale.details_corrected'
    : action === 'sale.details_corrected' && templateChange
      ? 'sale.service_changed'
      : action;
  const [customerPayments] = useState(() =>
    structuredClone(
      ledger.payments.filter((p) => p.customerId === job.customerId && !p.refundId && !walletLeg(p)),
    ),
  );
  const [paymentEdits, setPaymentEdits] = useState(() =>
    customerPayments.map((p) => ({
      eventId: crypto.randomUUID(),
      paymentId: p.id,
      expectedPayment: paymentCorrectionToken(p),
      paymentAmount: String(p.amount / 100),
      method: p.method,
      methodLabel: p.methodLabel ?? p.method,
      reference: p.reference,
    })),
  );
  const [detailsId] = useState(() => crypto.randomUUID());
  const [expectedAccount] = useState(() => accountToken(ledger, job.customerId));
  // A sale paid by several methods (a split payment) is refunded by them too, cash first by default
  // (owner, 23 Nov); staff can change each method's amount. Saved together, all or none.
  const paidBy = refundMethods(ledger, job.id, methods);
  const splitRefund = !request && paidBy.length > 1;
  const [refundParts, setRefundParts] = useState<Record<string, string> | null>(null);
  const parts =
    refundParts ??
    Object.fromEntries(
      cashFirst(
        paidBy,
        (() => {
          try {
            return money(refund || '0');
          } catch {
            return 0;
          }
        })(),
      ).map((p) => [p.label, p.amount ? (p.amount / 100).toFixed(2) : '']),
    );
  /** The refund as one change per method, each built on the records the one before leaves. */
  function refundEvents(): SupervisedEvent[] {
    const total = money(refund || '0');
    const rows = paidBy.map((m) => ({ ...m, part: money(parts[m.label] || '0') })).filter((m) => m.part > 0);
    if (rows.reduce((n, m) => n + m.part, 0) !== total)
      throw Error(`The methods' amounts must add up to the money returned (${currency(total)}).`);
    let current = ledger;
    const now = new Date().toISOString();
    return rows.map((m, i) => {
      const jobNow = current.jobs.find((j) => j.id === job.id)!;
      const each = {
        id: i === 0 ? id : crypto.randomUUID(),
        kind: 'sale.refunded',
        data: {
          jobId: job.id,
          baseVersion: jobNow.version ?? 1,
          expectedAccount: accountToken(current, job.customerId),
          reason,
          modifiedBy: actor.id,
          modifiedByLabel: actor.label,
          modifiedAt: now,
          refundAmount: m.part,
          method: m.kind,
          methodLabel: m.label,
          paidOn: saleDay(now),
        },
      } as SupervisedEvent;
      current = applySaleAdjustment(current, each) as Ledger;
      return each;
    });
  }
  const [materialVersions] = useState(() =>
    Object.fromEntries(ledger.materials.map((m) => [m.id, m.version])),
  );
  const [serviceVersions] = useState(() => Object.fromEntries(ledger.services.map((s) => [s.id, s.version])));
  const [paymentId, setPaymentId] = useState(customerPayments[0]?.id ?? ''),
    [paymentAmount, setPaymentAmount] = useState(String((customerPayments[0]?.amount ?? 0) / 100)),
    [paymentMethod, setPaymentMethod] = useState(
      customerPayments[0]?.methodLabel ?? customerPayments[0]?.method ?? '',
    ),
    [reference, setReference] = useState(customerPayments[0]?.reference ?? ''),
    [paidOn, setPaidOn] = useState(customerPayments[0]?.paidOn ?? '');
  const selectedPayment = customerPayments.find((p) => p.id === paymentId),
    selectedMaterial = ledger.materials.find((m) => m.id === materialId),
    chosenService = ledger.services.find((s) => s.id === serviceId),
    // A choice-of-materials service is sized by its first linked material.
    sizeMaterial =
      selectedMaterial ??
      (hasMaterialChoice(chosenService) ? serviceMaterial(ledger, chosenService) : undefined);
  // Confirmed choice of materials: corrections give the amount of each material really used.
  const confirmedChoice = !!job.materialChoice && !!job.materialUsed,
    choiceOptions = (job.materialChoice?.options ?? [])
      .map((id) => ledger.materials.find((m) => m.id === id))
      .filter((m) => !!m);
  const [choiceDraft, setChoiceDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(choiceOptions.map((m) => [m!.id, String(choiceUsed(ledger, job.id, m!.id))])),
  );
  const choiceUsages = () =>
    choiceOptions.map((m) => ({ materialId: m!.id, quantity: Number(choiceDraft[m!.id] || 0) }));
  const choiceFields = (legend: string, hint: string) => (
    <fieldset className="material-used">
      <legend>{legend}</legend>
      <p className="muted">{hint}</p>
      {choiceOptions.map((m, index) => (
        <label key={m!.id}>
          {m!.name} ({m!.measurementUnit}) · {w('recorded')} {choiceUsed(ledger, job.id, m!.id)}
          <input
            aria-label={`Really used ${index + 1}`}
            type="number"
            min="0"
            step="0.001"
            required
            value={choiceDraft[m!.id] ?? '0'}
            onChange={(e) => setChoiceDraft({ ...choiceDraft, [m!.id]: e.target.value })}
          />
        </label>
      ))}
    </fieldset>
  );
  const [stockIds] = useState(() =>
    Object.fromEntries(ledger.materials.map((m) => [m.id, crypto.randomUUID()])),
  );
  const [id] = useState(() => crypto.randomUUID()),
    [stockId] = useState(() => crypto.randomUUID());
  const mat = ledger.materials.find((m) => m.id === job.materialId),
    credit = walletBalance(ledger, job.customerId),
    availableReturn = returnableStock(ledger, job.id);
  // The customer's credit once the return is saved, for "Give the money back now".
  function returnCredit() {
    if (!isReturn || !(backCount > 0)) return credit;
    try {
      return walletBalance(applySaleAdjustment(ledger, event()) as Ledger, job.customerId);
    } catch {
      return credit;
    }
  }
  /** The refund saved straight after a return, from the records as the return leaves them. */
  function refundAfter(returnEvent: SupervisedEvent): { refund: SupervisedEvent; after: Ledger } {
    const after = applySaleAdjustment(ledger, returnEvent) as Ledger,
      jobAfter = after.jobs.find((j) => j.id === job.id)!,
      chosen = methods.find((m) => m.label === method),
      now = new Date().toISOString();
    if (!chosen) throw Error('Choose a refund payment method.');
    return {
      after,
      refund: {
        id: refundId,
        kind: 'sale.refunded',
        data: {
          jobId: job.id,
          baseVersion: jobAfter.version ?? 1,
          expectedAccount: accountToken(after, job.customerId),
          reason,
          modifiedBy: actor.id,
          modifiedByLabel: actor.label,
          modifiedAt: now,
          refundAmount: money(refund),
          method: chosen.kind,
          methodLabel: chosen.label,
          paidOn: saleDay(now),
        },
      } as SupervisedEvent,
    };
  }
  function event(): SupervisedEvent {
    const chosen = methods.find((m) => m.label === (action === 'payment.corrected' ? paymentMethod : method)),
      now = new Date().toISOString();
    if (effective === 'sale.service_changed') {
      if (request) throw Error('Ask an Admin to change the service of a job with a pricing template.');
      const change = serviceChangeEvent(
        ledger,
        job,
        {
          target: toTemplate ? 'template' : 'service',
          serviceId,
          quantity: Number(quantity),
          description,
          reason,
          stockMode,
          unitPrice: money(unitPrice || '0'),
          width: Number(width),
          height: Number(height),
          materialId,
          templateInputs,
          ...(onCustom ? { customTemplate: custom } : {}),
        },
        actor,
        expectedAccount,
        now,
      );
      return { ...change, id } as SupervisedEvent;
    }
    if (isReturn && !(backCount > 0)) throw Error('Enter how many items came back.');
    return {
      id,
      kind: effective,
      data: {
        jobId: job.id,
        baseVersion: job.version ?? 1,
        expectedAccount,
        reason,
        modifiedBy: actor.id,
        modifiedByLabel: actor.label,
        modifiedAt: now,
        ...(isReturn && effective === 'sale.details_corrected'
          ? {
              serviceId: job.serviceId,
              serviceVersion: serviceVersions[job.serviceId ?? ''],
              materialId: job.materialId || undefined,
              unitPrice:
                job.unitPrice ??
                Math.round(
                  job.amount /
                    ((job.quantity ?? 1) * (job.requireSize ? (job.width ?? 1) * (job.height ?? 1) : 1)),
                ),
              description: job.description,
              quantity: soldCount - backCount,
              width: Number(job.width ?? 1),
              height: Number(job.height ?? 1),
              stockMode: 'reconcile',
              stockIds,
              materialVersions,
            }
          : ['sale.details_corrected', 'sale.combined_corrected'].includes(action)
            ? {
                serviceId,
                serviceVersion: serviceVersions[serviceId],
                materialId: materialId || undefined,
                unitPrice: money(unitPrice),
                description,
                quantity: Number(quantity),
                width: Number(width),
                height: Number(height),
                stockMode,
                stockIds,
                materialVersions,
                ...(confirmedChoice && stockMode === 'reconcile' ? { choiceUsages: choiceUsages() } : {}),
                ...(action === 'sale.combined_corrected'
                  ? {
                      detailsId,
                      paymentEdits: paymentEdits.map((p) => ({
                        ...p,
                        paymentAmount: money(p.paymentAmount),
                      })),
                    }
                  : {}),
              }
            : action === 'payment.corrected'
              ? {
                  paymentId,
                  paymentAmount: money(paymentAmount),
                  expectedPayment: selectedPayment ? paymentCorrectionToken(selectedPayment) : undefined,
                  method: chosen?.kind ?? selectedPayment?.method,
                  methodLabel: chosen?.label ?? paymentMethod,
                  reference,
                  paidOn,
                }
              : action === 'sale.corrected'
                ? { amount: money(amount), description }
                : effective === 'sale.cancelled'
                  ? {
                      returnQuantity: confirmedChoice ? 0 : isReturn ? availableReturn : Number(returned),
                      materialVersion: materialVersions[job.materialId ?? ''],
                      stockEventId: stockId,
                      ...(confirmedChoice
                        ? { choiceUsages: choiceUsages(), stockIds, materialVersions }
                        : {}),
                    }
                  : {
                      refundAmount: money(refund),
                      method: chosen?.kind,
                      methodLabel: chosen?.label,
                      paidOn: saleDay(now),
                    }),
      },
    };
  }
  const creditAfterReturn = returnCredit();
  const comparison: { label: string; before: string; after: string }[] = [];
  const value = (n: unknown) => (n === null || n === undefined || n === '' ? '—' : String(n));
  const materialName = (id?: string | null) =>
    id ? (ledger.materials.find((m) => m.id === id)?.name ?? id) : w('No material');
  let proposed: Job = job,
    next: Ledger = ledger,
    previewNotice = '';
  try {
    const command = event();
    if (effective === 'sale.service_changed') proposed = quoteServiceChange(ledger, job, command.data);
    else if (['sale.details_corrected', 'sale.combined_corrected'].includes(effective))
      proposed = quoteCorrectedJob(ledger, job, command.data);
    else if (effective === 'sale.corrected') proposed = { ...job, description, amount: money(amount) };
    else if (effective === 'sale.cancelled') proposed = { ...job, amount: 0, productionStatus: 'Cancelled' };
    try {
      next = applySaleAdjustment(ledger, {
        ...command,
        data: { ...command.data, reason: reason.trim() || 'Correction preview' },
      });
      proposed = next.jobs.find((j) => j.id === job.id) ?? proposed;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (message !== 'Nothing changed.') previewNotice = message;
    }
  } catch (cause) {
    previewNotice = cause instanceof Error ? cause.message : String(cause);
  }
  const add = (label: string, before: unknown, after: unknown) =>
    comparison.push({ label, before: value(before), after: value(after) });
  if (action !== 'payment.corrected') {
    add('Name / description', job.description, proposed.description);
    add(w('Service'), job.service, proposed.service);
    add(w('Material'), materialName(job.materialId), materialName(proposed.materialId));
    add('Quantity', job.quantity, proposed.quantity);
    if (job.requireSize || proposed.requireSize) {
      add('Width', job.width, proposed.width);
      add('Height', job.height, proposed.height);
    }
    add(
      'Unit price',
      job.unitPrice === undefined ? '—' : currency(job.unitPrice),
      proposed.unitPrice === undefined ? '—' : currency(proposed.unitPrice),
    );
    add(w('Job charge'), currency(job.amount), currency(proposed.amount));
    add('Stage', stage(job.productionStatus ?? 'Added'), stage(proposed.productionStatus ?? 'Added'));
  }
  for (const original of action === 'sale.combined_corrected'
    ? customerPayments
    : action === 'payment.corrected' && selectedPayment
      ? [selectedPayment]
      : []) {
    const payment = next.payments.find((p) => p.id === original.id) ?? original,
      prefix =
        action === 'sale.combined_corrected'
          ? `Payment ${original.id.slice(0, 8).toUpperCase()} · `
          : 'Payment ';
    add(prefix + 'amount', currency(original.amount), currency(payment.amount));
    add(prefix + 'method', original.methodLabel ?? original.method, payment.methodLabel ?? payment.method);
    add(prefix + 'date', original.paidOn, payment.paidOn);
    add(prefix + 'reference', original.reference, payment.reference);
  }
  for (const payment of ledger.payments) {
    const revised = next.payments.find((p) => p.id === payment.id);
    if (!revised) continue;
    const allocated = payment.allocations.find((a) => a.jobId === job.id)?.amount ?? 0,
      revisedAllocated = revised.allocations.find((a) => a.jobId === job.id)?.amount ?? 0;
    if (allocated !== revisedAllocated)
      add(
        w(`Payment ${payment.id.slice(0, 8).toUpperCase()} · Job allocation`),
        currency(allocated),
        currency(revisedAllocated),
      );
  }
  add('Customer credit', currency(credit), currency(walletBalance(next, job.customerId)));
  add(
    'Customer outstanding',
    currency(customerBalance(ledger, job.customerId)),
    currency(customerBalance(next, job.customerId)),
  );
  const affectedMaterials = [
    ...new Set(
      [
        job.materialId,
        proposed.materialId,
        ...(next.saleAdjustments.find((a) => a.id === id)?.stockChanges?.map((c) => c.materialId) ?? []),
      ].filter(Boolean),
    ),
  ];
  for (const materialId of affectedMaterials) {
    const before = ledger.materials.find((m) => m.id === materialId),
      after = next.materials.find((m) => m.id === materialId);
    if (before && after)
      add(
        `Stock · ${before.name}`,
        `${before.available} ${before.measurementUnit}`,
        `${after.available} ${after.measurementUnit}`,
      );
  }
  const adjustment = next.saleAdjustments.find((a) => a.id === id);
  if (action === 'sale.combined_corrected' && adjustment) {
    const children = next.saleAdjustments.filter((a) => a.groupId === id && a.action === 'payment.corrected');
    for (const userId of [...new Set(children.map((a) => a.drawerActor).filter(Boolean))])
      add(
        `Expected cash · cashier ${userId?.slice(0, 8).toUpperCase()}`,
        currency(drawerSnapshot(ledger, userId).expectedCash),
        currency(drawerSnapshot(next, userId).expectedCash),
      );
    for (const closingId of [...new Set(children.map((a) => a.historicalClosingId).filter(Boolean))]) {
      const closing = ledger.drawerClosings.find((c) => c.id === closingId),
        before =
          (closing?.expectedCash ?? 0) +
          ledger.saleAdjustments
            .filter((a) => a.historicalClosingId === closingId)
            .reduce((n, a) => n + (a.cashDelta ?? 0), 0);
      add(
        `Historical expected cash · ${closingId?.slice(0, 8).toUpperCase()}`,
        currency(before),
        currency(
          before +
            children
              .filter((a) => a.historicalClosingId === closingId)
              .reduce((n, a) => n + (a.cashDelta ?? 0), 0),
        ),
      );
    }
    previewNotice = w(
      'Job and payment changes will be saved together. Original receipts and completed handovers remain available.',
    );
  }
  if (action === 'payment.corrected' && adjustment) {
    if (adjustment.drawerActor)
      add(
        'Expected cash · original cashier’s drawer',
        currency(drawerSnapshot(ledger, adjustment.drawerActor).expectedCash),
        currency(drawerSnapshot(next, adjustment.drawerActor).expectedCash),
      );
    else if (adjustment.historicalClosingId) {
      const closing = ledger.drawerClosings.find((c) => c.id === adjustment.historicalClosingId);
      const before =
        (closing?.expectedCash ?? 0) +
        ledger.saleAdjustments
          .filter((a) => a.historicalClosingId === adjustment.historicalClosingId)
          .reduce((n, a) => n + (a.cashDelta ?? 0), 0);
      add('Historical expected cash', currency(before), currency(before + (adjustment.cashDelta ?? 0)));
    }
    previewNotice = adjustment.historicalClosingId
      ? 'This affects historical drawer variance. The recorded handover stays unchanged.'
      : adjustment.drawerActor
        ? 'The cash difference is applied to the original cashier’s open drawer.'
        : 'This payment has no original drawer association.';
  }
  if (action === 'sale.refunded') add('Money returned', currency(0), currency(adjustment?.refundAmount ?? 0));

  return (
    <Modal
      title={request ? 'Request a correction' : 'Adjust sale'}
      wide
      busy={busy}
      onClose={onClose}
      footer={
        <DialogActions form={formId} busy={busy} onCancel={onClose}>
          {request
            ? submitted
              ? 'Retry sending'
              : 'Send for approval'
            : submitted
              ? 'Retry same adjustment'
              : 'Approve and save adjustment'}
        </DialogActions>
      }
    >
      {request && (
        <p className="muted">
          {w(
            'Nothing changes until an Admin or Manager approves. You can follow the request under My Sales.',
          )}
        </p>
      )}
      <p>
        {customerInfo(ledger.customers.find((c) => c.id === job.customerId)?.name)} · {job.service} · {' '}
        {w('Job')} #{job.id.slice(0, 8).toUpperCase()}
      </p>
      <p>
        Current charge: <strong>{currency(job.amount)}</strong> · Customer credit:{' '}
        <strong>{currency(credit)}</strong>
      </p>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <form
        id={formId}
        className="supervisor-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setError('');
          try {
            if (effective === 'sale.refunded' && splitRefund) {
              const all = refundEvents();
              setSubmitted(all[0]);
              await onSave(all.length === 1 ? all[0] : all);
              onClose();
              return;
            }
            const command = submitted ?? event();
            applySaleAdjustment(ledger, command);
            // Return and refund: check both before saving either.
            const second = isReturn && giveBack && !request ? refundAfter(command) : null;
            if (second) applySaleAdjustment(second.after, second.refund);
            setSubmitted(command);
            await onSave(command);
            if (second)
              try {
                await onSave(second.refund);
              } catch (cause) {
                throw Error(
                  `The return was saved, but the refund wasn't: ${cause instanceof Error ? cause.message : String(cause)} Give the money back with Refund customer credit.`,
                );
              }
            onClose();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
          }
        }}
      >
        <fieldset disabled={busy || !!submitted}>
          <label>
            Adjustment type
            <select
              value={action}
              onChange={(e) => setAction(e.target.value as SupervisedEvent['kind'] | 'items.returned')}
            >
              {job.productionStatus !== 'Cancelled' && (
                <>
                  {canReturn && <option value="items.returned">{w('Return items to stock')}</option>}
                  {!job.templateSnapshot && (
                    <option value="sale.combined_corrected">{w('Correct job and payments together')}</option>
                  )}
                  <option value="sale.corrected">Correct charge / description</option>
                  <option value="sale.details_corrected">
                    {w('Correct quantity / size / service / material')}
                  </option>
                  <option value="sale.cancelled">Cancel sale</option>
                </>
              )}
              <option value="payment.corrected">Correct payment details</option>
              <option value="sale.refunded">Refund customer credit</option>
            </select>
          </label>
          {isReturn && (
            <>
              <label>
                {w('Items returned')} ({w('sold')}: {soldCount})
                <input
                  type="number"
                  min="1"
                  max={soldCount}
                  step="1"
                  value={returnCount}
                  onChange={(e) => setReturnCount(e.target.value)}
                  required
                />
              </label>
              <p className="notice" role="status">
                {backCount >= soldCount
                  ? w('All of them: the sale is cancelled and its stock goes back.')
                  : `${backCount} ${w('of')} ${soldCount}: ${w('the charge goes down and their stock goes back.')}`}{' '}
                {w('Money already paid for them becomes the customer’s credit.')}
              </p>
              {!request && (
                <fieldset className="return-money">
                  <legend>{w('The money for them')}</legend>
                  <label className="check-label">
                    <input type="radio" checked={!giveBack} onChange={() => setGiveBack(false)} />{' '}
                    {w('Keep it as the customer’s credit')}
                  </label>
                  <label className="check-label">
                    <input
                      type="radio"
                      checked={giveBack}
                      onChange={() => {
                        setGiveBack(true);
                        if (!refund) setRefund(String(creditAfterReturn / 100));
                      }}
                    />{' '}
                    {w('Give the money back now (full or part)')}
                  </label>
                  {giveBack && (
                    <>
                      <div className="form-grid">
                        <label>
                          Money returned (₦)
                          <CurrencyInput
                            value={refund}
                            onValueChange={setRefund}
                            max={creditAfterReturn / 100}
                            required
                          />
                        </label>
                        <label>
                          Refund method
                          <SearchSelect
                            label="Refund method"
                            value={method}
                            onChange={setMethod}
                            required
                            options={methods.map((m) => ({
                              value: m.label,
                              label: m.displayLabel || m.label,
                            }))}
                          />
                        </label>
                      </div>
                      <p className="muted">
                        Up to {currency(creditAfterReturn)} (the customer’s credit after the return). The rest
                        stays as credit.
                      </p>
                    </>
                  )}
                </fieldset>
              )}
              {request && (
                <p className="muted">
                  {w('The money becomes the customer’s credit once approved; a refund is given after that.')}
                </p>
              )}
            </>
          )}
          {action === 'sale.corrected' && (
            <div className="form-grid">
              <label>
                Corrected description
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  required
                  maxLength={500}
                />
              </label>
              <label>
                Corrected charge (₦)
                <CurrencyInput value={amount} onValueChange={setAmount} required />
              </label>
            </div>
          )}
          {['sale.details_corrected', 'sale.combined_corrected'].includes(action) && (
            <>
              <h3>{w('Job details')}</h3>
              <div className="form-grid">
                <label>
                  {w('Corrected service')}
                  <SearchSelect
                    label={w('Corrected service')}
                    value={serviceId}
                    required
                    placeholder={w('Choose a service')}
                    options={[
                      // Custom (build a price), for a job corrected on its own.
                      ...(action === 'sale.details_corrected' &&
                      ledger.pricing?.enabled &&
                      customAccess.canBuild
                        ? [customPriceOption()]
                        : []),
                      ...(custom ? [{ value: custom.id, label: `${w('Custom')}: ${custom.name}` }] : []),
                      ...ledger.services
                        .filter((s) => !s.archived && !s.private)
                        .map((s) => ({ value: s.id, label: s.description })),
                      // A pricing template, for a job corrected on its own (not with payments).
                      ...(action === 'sale.details_corrected' && ledger.pricing?.enabled
                        ? ledger.pricing.templates
                            .filter((t) => !t.archived)
                            .map((t) => ({ value: t.id, label: `${w('Template')}: ${t.name}` }))
                        : []),
                    ]}
                    onChange={(next) => {
                      if (next === CUSTOM_PRICE) {
                        setBuilding(true);
                        return;
                      }
                      if (custom && next === custom.id) {
                        setServiceId(next);
                        setMaterialId('');
                        return;
                      }
                      if (isTemplate(ledger, next)) {
                        setServiceId(next);
                        setMaterialId('');
                        setTemplateInputs(
                          next === job.serviceId && job.templateSnapshot
                            ? editableInputs(job.templateSnapshot)
                            : {},
                        );
                        return;
                      }
                      const service = ledger.services.find((s) => s.id === next)!;
                      setServiceId(service.id);
                      setMaterialId(service.materialId ?? '');
                      // A job sold on a price list (Wholesale…) starts at the list's price.
                      let price = service.price;
                      try {
                        price = listedService(service, job.priceList ?? '', Number(quantity) || 1).service
                          .price;
                      } catch {
                        // Below the list's minimum and refused: the retail price, to be typed over.
                      }
                      setUnitPrice(String(price / 100));
                    }}
                  />
                </label>
                {building && (
                  <CustomPriceDialog
                    ledger={ledger}
                    editing={custom ?? undefined}
                    onUse={(t) => {
                      setCustom(t);
                      setServiceId(t.id);
                      setMaterialId('');
                      setTemplateInputs({});
                      setBuilding(false);
                    }}
                    onClose={() => setBuilding(false)}
                  />
                )}
                {onCustom && custom && (
                  <div className="full-width">
                    <CustomPriceLine template={custom} onEdit={() => setBuilding(true)} />
                  </div>
                )}
                {chosenTemplate ? (
                  <div className="full-width">
                    <TemplateInputs
                      template={chosenTemplate}
                      ledger={ledger}
                      value={templateInputs}
                      onChange={setTemplateInputs}
                    />
                  </div>
                ) : hasMaterialChoice(chosenService) ? (
                  <p className="muted">
                    {w('Material')}: {w('chosen in production from')}{' '}
                    {choiceOptions.map((m) => m!.name).join(', ')}
                  </p>
                ) : (
                  <label>
                    {w('Corrected material')}
                    <SearchSelect
                      label={w('Corrected material')}
                      value={materialId}
                      pinned={[{ value: '', label: w('No material') }]}
                      options={ledger.materials
                        .filter((m) => !m.archived)
                        .map((m) => ({ value: m.id, label: m.name }))}
                      onChange={setMaterialId}
                    />
                  </label>
                )}
                <label>
                  Corrected quantity
                  <input
                    type="number"
                    min="0.001"
                    max="1000000"
                    step="0.001"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    required
                  />
                </label>
                {!chosenTemplate && sizeMaterial?.requireSize && (
                  <>
                    <label>
                      Corrected width
                      <input
                        type="number"
                        min="0.001"
                        max="1000000"
                        step="0.001"
                        value={width}
                        onChange={(e) => setWidth(e.target.value)}
                        required
                      />
                    </label>
                    <label>
                      Corrected height
                      <input
                        type="number"
                        min="0.001"
                        max="1000000"
                        step="0.001"
                        value={height}
                        onChange={(e) => setHeight(e.target.value)}
                        required
                      />
                    </label>
                  </>
                )}
                {chosenTemplate ? (
                  <p className="muted">{w('The price is worked out by the template from these inputs.')}</p>
                ) : (
                  <label>
                    Corrected unit price (₦)
                    <CurrencyInput value={unitPrice} onValueChange={setUnitPrice} required />
                    <small className="muted">
                      {sizeMaterial?.requireSize
                        ? 'Rate per size unit: quantity × width × height × unit price.'
                        : 'Rate per item: quantity × unit price.'}{' '}
                      {w('This changes this job only.')}
                    </small>
                  </label>
                )}
                <label>
                  Corrected description
                  <input
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    required
                    maxLength={500}
                  />
                </label>
              </div>
              <label>
                {w('Material usage treatment')}
                <select value={stockMode} onChange={(e) => setStockMode(e.target.value)} required>
                  <option value="">Choose how to handle stock</option>
                  <option value="reconcile">Correct the stock deduction — original entry was wrong</option>
                  <option value="keep">{w('Keep actual usage — the material was already consumed')}</option>
                </select>
              </label>
              <p className="muted">
                {w(
                  'Stock corrections adjust only the difference. Keeping actual usage changes the job and charge without restoring consumed material. Waste records remain separate.',
                )}
              </p>
              {confirmedChoice &&
                stockMode === 'reconcile' &&
                choiceFields(
                  w('Material really used'),
                  w('Enter how much of each material this job really used. Stock moves by the difference.'),
                )}
            </>
          )}
          {action === 'sale.combined_corrected' && (
            <>
              <h3>Payments for this customer</h3>
              <p className="muted">
                {w(
                  'Edit the job and any of these payment records in one approval. Each payment may cover other jobs for this customer; its allocation and drawer effects appear below. Additional money received and refunds should be recorded through their normal actions.',
                )}
              </p>
              {paymentEdits.map((edit, index) => (
                <section
                  className="combined-payment"
                  aria-label={`Payment ${edit.paymentId.slice(0, 8).toUpperCase()}`}
                  key={edit.paymentId}
                >
                  <h4>Payment #{edit.paymentId.slice(0, 8).toUpperCase()}</h4>
                  <div className="form-grid">
                    <label>
                      Corrected amount paid (₦)
                      <CurrencyInput
                        value={edit.paymentAmount}
                        onValueChange={(value) =>
                          setPaymentEdits((current) =>
                            current.map((p, i) => (i === index ? { ...p, paymentAmount: value } : p)),
                          )
                        }
                        required
                      />
                    </label>
                    <label>
                      Corrected payment method
                      <SearchSelect
                        label="Corrected payment method"
                        value={edit.methodLabel}
                        required
                        onChange={(next) => {
                          const chosen = methods.find((m) => m.label === next);
                          if (!chosen) return;
                          setPaymentEdits((current) =>
                            current.map((p, i) =>
                              i === index
                                ? {
                                    ...p,
                                    method: chosen.kind as 'Cash' | 'POS' | 'Transfer',
                                    methodLabel: chosen.label,
                                  }
                                : p,
                            ),
                          );
                        }}
                        options={[
                          ...(methods.some((m) => m.label === edit.methodLabel)
                            ? []
                            : [{ value: edit.methodLabel, label: edit.methodLabel }]),
                          ...methods.map((m) => ({ value: m.label, label: m.displayLabel || m.label })),
                        ]}
                      />
                    </label>
                    <label>
                      Corrected payment reference
                      <input
                        maxLength={500}
                        value={edit.reference}
                        onChange={(event) =>
                          setPaymentEdits((current) =>
                            current.map((p, i) =>
                              i === index ? { ...p, reference: event.target.value } : p,
                            ),
                          )
                        }
                      />
                    </label>
                  </div>
                </section>
              ))}
              {!paymentEdits.length && (
                <p>{w('No payment record for this customer. You can still correct the job details here.')}</p>
              )}
            </>
          )}
          {action === 'payment.corrected' && (
            <>
              <h3>Payment details</h3>
              <label>
                Payment to correct
                <select
                  value={paymentId}
                  required
                  onChange={(e) => {
                    const payment = customerPayments.find((p) => p.id === e.target.value)!;
                    setPaymentId(payment.id);
                    setPaymentAmount(String(payment.amount / 100));
                    setPaymentMethod(payment.methodLabel ?? payment.method);
                    setReference(payment.reference);
                    setPaidOn(payment.paidOn);
                  }}
                >
                  <option value="">Choose a payment</option>
                  {customerPayments.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.id.slice(0, 8).toUpperCase()} · {currency(p.amount)} · {p.methodLabel ?? p.method}
                    </option>
                  ))}
                </select>
              </label>
              <div className="form-grid">
                <label>
                  Corrected amount paid (₦)
                  <CurrencyInput value={paymentAmount} onValueChange={setPaymentAmount} required />
                </label>
                <label>
                  Corrected payment method
                  <SearchSelect
                    label="Corrected payment method"
                    value={paymentMethod}
                    onChange={setPaymentMethod}
                    required
                    options={[
                      ...(!methods.some((m) => m.label === paymentMethod) && paymentMethod
                        ? [{ value: paymentMethod, label: paymentMethod }]
                        : []),
                      ...methods.map((m) => ({ value: m.label, label: m.displayLabel || m.label })),
                    ]}
                  />
                </label>
                <label>
                  Corrected payment date
                  <input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} required />
                </label>
                <label>
                  Corrected payment reference
                  <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={500} />
                </label>
              </div>
              <p className="muted">
                {w(
                  'Correct a mistaken record here. Record additional money received through checkout, and money returned through a refund. Increasing the recorded amount pays outstanding jobs first; reducing it removes unspent credit first, then reopens the affected job balances.',
                )}
              </p>
            </>
          )}
          {action === 'sale.cancelled' && (
            <>
              <p className="notice notice-warning">
                The charge becomes zero and paid allocations become customer credit. Money is returned through
                a separate refund.
              </p>
              {confirmedChoice ? (
                choiceFields(
                  w('Material really used'),
                  w(
                    'Enter how much of each material was really used. The rest goes back to stock. Leave as recorded if it was all used.',
                  ),
                )
              ) : mat && !mat.archived && availableReturn > 0 ? (
                <label>
                  {w('Usable material returned')} ({mat.measurementUnit})
                  <input
                    type="number"
                    min="0"
                    max={availableReturn}
                    step="0.001"
                    value={returned}
                    onChange={(e) => setReturned(e.target.value)}
                    required
                  />
                  <small>
                    Maximum {availableReturn}.{' '}
                    {w('Return only unused, reusable material. Leave zero for materials already used.')}
                  </small>
                </label>
              ) : (
                <p>{w('No recorded material usage is eligible for stock return.')}</p>
              )}
            </>
          )}
          {action === 'sale.refunded' && (
            <>
              <p>
                Record this after returning the money. Available credit is {currency(credit)}
                {w('; the job charge will stay the same.')}
              </p>
              <div className="form-grid">
                <label>
                  Money returned (₦)
                  <CurrencyInput value={refund} onValueChange={setRefund} max={credit / 100} required />
                </label>
                {!splitRefund && (
                  <label>
                    Refund method
                    <SearchSelect
                      label="Refund method"
                      value={method}
                      onChange={setMethod}
                      required
                      options={methods.map((m) => ({ value: m.label, label: m.displayLabel || m.label }))}
                    />
                  </label>
                )}
              </div>
              {splitRefund && (
                <fieldset>
                  <legend>Refund by (paid by these methods; cash first)</legend>
                  <div className="form-grid">
                    {paidBy.map((m) => (
                      <label key={m.label}>
                        {m.label} (paid {currency(m.paid)})
                        <CurrencyInput
                          aria-label={`Refund by ${m.label}`}
                          value={parts[m.label] ?? ''}
                          max={m.paid / 100}
                          onValueChange={(v) => setRefundParts({ ...parts, [m.label]: v })}
                        />
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {(splitRefund
                ? paidBy.some((m) => m.kind === 'Cash')
                : methods.find((m) => m.label === method)?.kind === 'Cash') && (
                <p className="muted">
                  Cash refunds are deducted from your drawer, the approving user’s drawer.
                </p>
              )}
            </>
          )}
          <label>
            Reason
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} />
          </label>
          <section className="correction-comparison" aria-label="Correction comparison">
            <h3>Review changes</h3>
            <table>
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col">Original</th>
                  <th scope="col">Corrected</th>
                </tr>
              </thead>
              <tbody>
                {comparison.map((row) => (
                  <tr key={row.label} className={row.before !== row.after ? 'comparison-changed' : ''}>
                    <th scope="row">{row.label}</th>
                    <td>{row.before}</td>
                    <td>
                      {row.before !== row.after ? (
                        <strong>
                          {row.after}
                          <small>Changed</small>
                        </strong>
                      ) : (
                        row.after
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {previewNotice && (
              <p className="muted" role="status">
                {previewNotice}
              </p>
            )}
          </section>
          <label className="check-label">
            <input type="checkbox" key={action} required />{' '}
            {request
              ? w('I confirm these are the right corrections.')
              : w('I approve these changes and confirm the material or money returned.')}
          </label>
        </fieldset>
        {submitted && (
          <p className="muted">
            This request is fixed for a safe retry. If the records changed, close this dialog, sync and reopen
            it.
          </p>
        )}
      </form>
    </Modal>
  );
}
