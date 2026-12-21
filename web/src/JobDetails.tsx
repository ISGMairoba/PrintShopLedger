import { customerInfo } from './customer-privacy.mjs';
import { TeamChips } from './TeamAssign';
import { listName } from './price-lists.mjs';
import { JobWorkRecords } from './TeamPage';
import { jobBalanceFast } from './balances.mjs';
import ExtraMaterials from './ExtraMaterials';
import MaterialCheckSection from './MaterialCheckSection';
import JobParts from './JobParts';
import DeadlineProgress from './DeadlineProgress';
import Icon from './Icon';
import { TemplateSummary } from './TemplateFields';
import Modal from './Modal';
import { deadlineState } from './job-deadlines.mjs';
import JobActions, { type HoldChange, type ProgressMode } from './JobActions';
import { AdjustmentHistory } from './SaleAdjustmentsPage';
import { paymentName } from './business-options.mjs';
import { currency, dateLabel, shortId } from './app/shared';
import type {
  JobExtraMaterialsEvent,
  JobHandoverEvent,
  JobMaterialCorrectionEvent,
  JobMaterialsCheckEvent,
  Job,
  Ledger,
} from './types';
import { useWords } from './Words';

const lagosTime = (value: string) =>
  new Date(value).toLocaleString('en-NG', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

type Props = {
  job: Job;
  ledger: Ledger;
  busy: boolean;
  /** Any held sync conflict (blocks adjustments). */
  hasConflict: boolean;
  /** A legacy sync conflict (blocks job actions and payments). */
  legacyConflict: boolean;
  /** Pending work for this customer is held for review. */
  customerHeld: boolean;
  /** The user may open Sale Adjustments. */
  canAdjust: boolean;
  /** Adjustments can be saved now (online, or the local trial). */
  canSave: boolean;
  onDue?: (jobs: Job[]) => void;
  onClose: () => void;
  onAdjust: (job: Job) => void;
  onAction: (job: Job, mode: ProgressMode) => void;
  onPayment: (customerId: string) => void;
  /** Who is signed in, and saving materials added in production (left out: not allowed). */
  actor?: { id: string; label: string };
  onExtraMaterials?: (event: JobExtraMaterialsEvent) => Promise<void>;
  /** The materials check (confirm, approve, correct); level decides approval. */
  checkActor?: { id: string; label: string; level: number; confirms: boolean };
  onMaterialsCheck?: (event: JobMaterialsCheckEvent | JobMaterialCorrectionEvent) => Promise<void>;
  onHold?: (job: Job, hold: HoldChange) => Promise<void>;
  /** Part orders: record done so far and hand over parts (left out: view only). */
  onParts?: (event: JobHandoverEvent) => Promise<void>;
  /** Admins, managers and up may take back the latest handover. */
  canRemoveHandover?: boolean;
};

/** One job: amounts, payment history, adjustments and the next actions. */
export default function JobDetails({
  job,
  ledger,
  busy,
  hasConflict,
  legacyConflict,
  customerHeld,
  canAdjust,
  canSave,
  onDue,
  onClose,
  onAdjust,
  onAction,
  onPayment,
  actor,
  onExtraMaterials,
  checkActor,
  onMaterialsCheck,
  onHold,
  onParts,
  canRemoveHandover = false,
}: Props) {
  const { w } = useWords();
  const customerName = (id: string) =>
    ledger.customers.find((customer) => customer.id === id)?.name ?? 'Unknown customer';
  return (
    <Modal
      title={job.description}
      wide
      busy={busy}
      onClose={onClose}
      footer={
        <div className="dialog-action-buttons">
          {canAdjust && (
            <button
              type="button"
              className="secondary"
              disabled={busy || hasConflict || !canSave}
              onClick={() => onAdjust(job)}
            >
              <Icon name="adjustments" /> Adjust sale / refund
            </button>
          )}
          <button
            type="button"
            disabled={busy || legacyConflict || customerHeld || jobBalanceFast(ledger, job).outstanding <= 0}
            onClick={() => onPayment(job.customerId)}
          >
            <Icon name="payments" /> Receive customer payment
          </button>
        </div>
      }
    >
      <span className="eyebrow">
        {w('JOB')} #{shortId(job.id)}
      </span>
      <p>
        {customerInfo(customerName(job.customerId))} · {job.service}
      </p>
      <p className="muted">
        Added by {job.createdByLabel || 'Not recorded'} on {lagosTime(job.createdAt)}
        {job.modifiedAt && job.modifiedAt !== job.createdAt
          ? ` · Last changed by ${job.modifiedByLabel || 'Not recorded'} on ${lagosTime(job.modifiedAt)}`
          : ''}
      </p>
      {(job.priceList || job.lastSheet) && (
        <p className="muted" data-job-extra>
          {job.priceList ? `${listName(job.priceList)} prices` : ''}
          {job.priceList && job.lastSheet ? ' · ' : ''}
          {job.lastSheet ? `${job.productionStatus ?? 'Stage'} entered from job list ${job.lastSheet}` : ''}
        </p>
      )}
      {(job.discountAmount ?? 0) > 0 && (
        <p className="muted">
          Price {currency(job.grossAmount ?? job.amount)} · Discount −{currency(job.discountAmount ?? 0)}
          {job.discount?.reason ? ` · ${job.discount.reason}` : ''} · given by{' '}
          {job.createdByLabel || 'Not recorded'}
        </p>
      )}
      <DeadlineProgress job={job} />
      <TeamChips job={job} />
      <JobWorkRecords job={job} />
      {onDue && !['Completed', 'Collected', 'Cancelled'].includes(job.productionStatus ?? '') && (
        <button className="secondary spaced-action" disabled={busy} onClick={() => onDue([job])}>
          Change due date
        </button>
      )}
      {!!job.dueHistory?.length && (
        <details>
          <summary>Due-date history</summary>
          {job.dueHistory.map((h) => (
            <p key={h.id}>
              {h.from ? lagosTime(h.from) : 'No deadline'} → {h.to ? lagosTime(h.to) : 'No deadline'}
              <br />
              {h.reason} · {h.changedBy} · {lagosTime(h.changedAt)}
            </p>
          ))}
        </details>
      )}
      {job.templateSnapshot && (
        <TemplateSummary snapshot={job.templateSnapshot} quantity={job.quantity ?? 1} amount={job.amount} />
      )}
      <div className="detail-summary">
        <span>
          {w('Job amount')} <strong>{currency(job.amount)}</strong>
        </span>
        <span>
          Paid <strong>{currency(jobBalanceFast(ledger, job).paid)}</strong>
        </span>
        <span>
          Outstanding <strong>{currency(jobBalanceFast(ledger, job).outstanding)}</strong>
        </span>
      </div>
      {job.productionStatus === 'Cancelled' && (
        <p className="notice notice-warning">
          This sale was cancelled. Original receipts and adjustments remain in history.
        </p>
      )}
      <h3>Payment history</h3>
      {ledger.payments
        .filter((payment) => payment.allocations.some((allocation) => allocation.jobId === job.id))
        .map((payment) => (
          <div className="history" key={payment.id}>
            <span>
              {dateLabel(payment.paidOn)} · {paymentName(payment)}
              <small>{payment.reference || `Payment #${shortId(payment.id)}`}</small>
            </span>
            <strong>
              {currency(payment.allocations.find((allocation) => allocation.jobId === job.id)!.amount)}
            </strong>
          </div>
        ))}
      {!ledger.payments.some((payment) =>
        payment.allocations.some((allocation) => allocation.jobId === job.id),
      ) && <p className="muted">No payments recorded yet.</p>}
      <AdjustmentHistory
        records={ledger.saleAdjustments.filter(
          (r) =>
            r.jobId === job.id ||
            r.paymentChanges.some((p) =>
              [...p.before.allocations, ...p.after.allocations].some((a) => a.jobId === job.id),
            ),
        )}
      />
      {job.hold && (
        <p className="notice notice-warning">
          On hold since {lagosTime(job.hold.heldAt)}: {job.hold.reason}
          {job.hold.note ? ` — ${job.hold.note}` : ''} ({job.hold.heldByLabel})
        </p>
      )}
      {!!job.holdHistory?.length && (
        <details>
          <summary>Hold history ({job.holdHistory.length})</summary>
          {job.holdHistory.map((h) => (
            <p key={h.heldAt}>
              {h.reason}
              {h.note ? ` — ${h.note}` : ''} · at {h.stage} · {lagosTime(h.heldAt)} ({h.heldByLabel}) →{' '}
              {lagosTime(h.resumedAt)} ({h.resumedByLabel})
            </p>
          ))}
        </details>
      )}
      {job.workflowName && <p className="muted">Workflow: {job.workflowName}</p>}
      <MaterialCheckSection
        ledger={ledger}
        job={job}
        busy={busy || legacyConflict}
        actor={checkActor}
        onSave={onMaterialsCheck}
      />
      {actor && (
        <ExtraMaterials
          job={job}
          ledger={ledger}
          busy={busy || legacyConflict}
          actor={actor}
          onSave={onExtraMaterials}
        />
      )}
      <JobParts
        job={job}
        ledger={ledger}
        busy={busy || legacyConflict}
        actor={actor}
        onSave={onParts}
        canRemove={canRemoveHandover}
        onPayment={customerHeld ? undefined : onPayment}
      />
      <section className="job-detail-stage" aria-label={w('Job stage')}>
        <h3>{w('Job stage')}</h3>
        <JobActions job={job} busy={busy || legacyConflict} onAction={onAction} onHold={onHold} />
      </section>
    </Modal>
  );
}
