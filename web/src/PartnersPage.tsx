import { customerInfo } from './customer-privacy.mjs';
import PartnerPrices from './PartnerPrices';
import SearchSelect from './SearchSelect';
import { currency } from './screen-money';
import { useId, useState } from 'react';
import DialogActions from './DialogActions';
import Icon from './Icon';
import Modal from './Modal';
import { END_RULES, readyToStock, refillNeeded, stockFrom } from './partners.mjs';
import { collectingInParts, costAbovePrice } from './partner-report.mjs';
import type { Customer, Job, Ledger, PartnerItem, Service } from './types';

type Save = (kind: string, data: Record<string, unknown>) => Promise<void>;
type Dialog =
  | { kind: 'add' }
  | { kind: 'edit'; item: PartnerItem }
  | { kind: 'build'; item: PartnerItem }
  | { kind: 'count'; item: PartnerItem }
  | { kind: 'design'; item: PartnerItem }
  | { kind: 'end'; item: PartnerItem }
  | null;

/**
 * Partners (plans/partners.md): stock kept for regular clients. One card per partner item, with stock
 * on hand against the agreed level, and its actions: prepare stock (a job made in the best batch
 * size), count it, change the design, edit or end the agreement. Completed jobs whose stock is
 * ready are added to stock here.
 */
export default function PartnersPage({
  ledger,
  level,
  busy,
  canSave,
  onSave,
  onSaveService,
  onSell,
}: {
  ledger: Ledger;
  level: number;
  busy: boolean;
  canSave: boolean;
  onSave: Save;
  /** Mark a service as made for a partner (service.updated). */
  onSaveService: (service: Service, partnerOf: string) => Promise<void>;
  /** Open Point of Service for the partner. */
  onSell?: (customerId: string) => void;
}) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [history, setHistory] = useState<string | null>(null);
  const items = [...(ledger.partnerItems ?? [])].sort(
    (a, b) =>
      (a.status === 'ended' ? 1 : 0) - (b.status === 'ended' ? 1 : 0) ||
      name(ledger, a).localeCompare(name(ledger, b)),
  );
  const ready = readyToStock(ledger) as Job[];
  // Partner jobs being collected in parts ("200 of 300 collected").
  const parts = collectingInParts(ledger);
  const off = busy || !canSave;
  const run = async (action: () => Promise<void>, done: string) => {
    setError('');
    try {
      await action();
      setNotice(done);
      setDialog(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  return (
    <section className="panel partners">
      <PartnerPrices ledger={ledger} manager={level >= 3} disabled={off} save={onSave} />
      <div className="section-heading">
        <h3>Finished stock</h3>
        {level >= 3 && (
          <button type="button" disabled={off} data-opens-dialog onClick={() => setDialog({ kind: 'add' })}>
            <Icon name="add" /> Add stock agreement
          </button>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="success" role="status">
          {notice}
        </p>
      )}
      {!canSave && <p className="muted">Partner stock is kept online: connect to change it.</p>}
      {ready.length > 0 && (
        <div className="notice" role="status">
          <strong>Ready to add to stock</strong>
          {ready.map((job) => (
            <div key={job.id} className="material-actions">
              <span>
                {job.description} · adds {stockFrom(job)}
              </span>
              <button
                type="button"
                disabled={off}
                onClick={() =>
                  void run(
                    () =>
                      onSave('partner.stock_built', {
                        id: job.partnerBuild?.itemId ?? job.partner?.itemId,
                        jobId: job.id,
                      }),
                    `${stockFrom(job)} added to stock.`,
                  )
                }
              >
                Add to stock
              </button>
            </div>
          ))}
        </div>
      )}
      {items.length === 0 ? (
        <p className="muted">
          Stock agreements reserve finished goods made for one customer. Set a price above for a shared
          service or template.
        </p>
      ) : (
        <div className="card-grid">
          {items.map((item) => {
            const service = ledger.services.find((s) => s.id === item.id);
            const refill = refillNeeded(item);
            const low = item.status === 'active' && item.onHand < item.refillAt;
            const above = item.status === 'active' ? costAbovePrice(ledger, item) : null;
            const collecting = parts.filter((p) => p.job.partner?.itemId === item.id);
            return (
              <article key={item.id} className={`card${item.status === 'ended' ? ' muted' : ''}`}>
                <h3>{name(ledger, item)}</h3>
                <p>
                  <strong>
                    {item.onHand} / {item.agreedStock}
                  </strong>{' '}
                  on hand · refill below {item.refillAt} · batch {item.batchSize}
                  {low && <span className="badge warning">Low</span>}
                </p>
                <small>
                  {currency(service?.price ?? 0)} each · design {item.design}
                  {item.oldDesignStock ? ` (old design first: ${item.oldDesignStock})` : ''}
                  {item.status === 'ended' ? ` · ended (${endLabel(item.endRule)})` : ''}
                  {item.reviewOn ? ` · price review ${item.reviewOn}` : ''}
                </small>
                {above && (
                  <p className="danger-text" role="alert" data-partner-cost>
                    One now costs {currency(above.cost)} to make, above its price of {currency(above.price)}.
                    Review the price with the partner.
                  </p>
                )}
                {collecting.map((p) => (
                  <small key={p.job.id} className="stock-near-text">
                    {p.job.description}: {p.collected} of {p.total} collected
                  </small>
                ))}
                {item.status === 'active' && (
                  <div className="material-actions">
                    {onSell && (
                      <button type="button" className="secondary" onClick={() => onSell(item.customerId)}>
                        Sell
                      </button>
                    )}
                    {level >= 2 && (
                      <button
                        type="button"
                        disabled={off}
                        data-opens-dialog
                        onClick={() => setDialog({ kind: 'build', item })}
                      >
                        Prepare stock{refill && item.refillPrompt !== 'never' ? ` (${refill})` : ''}
                      </button>
                    )}
                    {level >= 2 && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={off}
                        data-opens-dialog
                        onClick={() => setDialog({ kind: 'count', item })}
                      >
                        Count
                      </button>
                    )}
                    {level >= 3 && (
                      <>
                        <button
                          type="button"
                          className="secondary"
                          disabled={off}
                          data-opens-dialog
                          onClick={() => setDialog({ kind: 'edit', item })}
                        >
                          Agreement
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          disabled={off}
                          data-opens-dialog
                          onClick={() => setDialog({ kind: 'design', item })}
                        >
                          New design
                        </button>
                        <button
                          type="button"
                          className="secondary danger-text"
                          disabled={off}
                          data-opens-dialog
                          onClick={() => setDialog({ kind: 'end', item })}
                        >
                          End
                        </button>
                      </>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  className="text-button"
                  aria-expanded={history === item.id}
                  onClick={() => setHistory(history === item.id ? null : item.id)}
                >
                  History
                </button>
                {history === item.id && (
                  <ul className="compact-list">
                    {[...item.moves].reverse().map((m, i) => (
                      <li key={`${m.at}-${i}`}>
                        {new Date(m.at).toLocaleDateString()} · {moveLabel(m)} · {m.onHand} on hand
                        {m.byLabel ? ` · ${m.byLabel}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      )}
      {dialog && (dialog.kind === 'add' || dialog.kind === 'edit') && (
        <AgreementDialog
          ledger={ledger}
          item={dialog.kind === 'edit' ? dialog.item : null}
          busy={off}
          error={error}
          onClose={() => setDialog(null)}
          onSave={(customer, service, values) =>
            run(
              async () => {
                if (service.production?.partnerOf !== customer.id) await onSaveService(service, customer.id);
                const existing = dialog.kind === 'edit' ? dialog.item : null;
                await onSave('partner.item_saved', {
                  id: service.id,
                  customerId: customer.id,
                  baseVersion: existing?.version ?? 0,
                  ...values,
                });
              },
              `${service.description} is a partner item for ${customerInfo(customer.name)}.`,
            )
          }
        />
      )}
      {dialog?.kind === 'build' && (
        <NumberDialog
          title={`Prepare ${name(ledger, dialog.item)}`}
          label="How many to prepare"
          start={refillNeeded(dialog.item) ?? dialog.item.batchSize}
          action="Prepare"
          busy={off}
          error={error}
          note="A job for the partner at no charge, with this item's own steps; its materials are taken when they are confirmed in production. When it is completed, add it to stock here."
          onClose={() => setDialog(null)}
          onSave={(quantity) =>
            run(
              () =>
                onSave('partner.build_started', { id: dialog.item.id, jobId: crypto.randomUUID(), quantity }),
              `A job to prepare ${quantity} is on the Jobs page.`,
            )
          }
        />
      )}
      {dialog?.kind === 'count' && (
        <NumberDialog
          title={`Count ${name(ledger, dialog.item)}`}
          label="On hand now"
          start={dialog.item.onHand}
          action="Save count"
          reason
          busy={off}
          error={error}
          onClose={() => setDialog(null)}
          onSave={(quantity, reason) =>
            run(
              () => onSave('partner.stock_adjusted', { id: dialog.item.id, quantity, reason }),
              `Stock set to ${quantity}.`,
            )
          }
        />
      )}
      {dialog?.kind === 'design' && (
        <NumberDialog
          title={`New design for ${name(ledger, dialog.item)}`}
          action="Start design"
          reason
          busy={off}
          error={error}
          note={`Design ${dialog.item.design + 1}. The ${dialog.item.onHand} already made (design ${dialog.item.design}) are used first; new stock is the new design.`}
          onClose={() => setDialog(null)}
          onSave={(_, reason) =>
            run(() => onSave('partner.design_changed', { id: dialog.item.id, reason }), 'New design started.')
          }
        />
      )}
      {dialog?.kind === 'end' && (
        <EndDialog
          item={dialog.item}
          title={name(ledger, dialog.item)}
          busy={off}
          error={error}
          onClose={() => setDialog(null)}
          onSave={(endRule) =>
            run(() => onSave('partner.ended', { id: dialog.item.id, endRule }), 'Agreement ended.')
          }
        />
      )}
    </section>
  );
}

const name = (ledger: Ledger, item: PartnerItem) => {
  const who = ledger.customers.find((c) => c.id === item.customerId)?.name ?? 'Partner';
  const what = ledger.services.find((s) => s.id === item.id)?.description ?? 'Removed item';
  return `${customerInfo(who)}: ${what}`;
};
const endLabel = (rule: string) => END_RULES.find(([k]) => k === rule)?.[1] ?? rule;
const moveLabel = (m: PartnerItem['moves'][number]) =>
  m.kind === 'build'
    ? `Preparing ${m.planned}`
    : m.kind === 'built'
      ? `Prepared +${m.quantity}`
      : m.kind === 'sold'
        ? `Sold from stock ${m.quantity}`
        : m.kind === 'leftover'
          ? `Batch left over +${m.quantity}`
          : m.kind === 'set'
            ? `Counted ${(m.quantity ?? 0) >= 0 ? '+' : ''}${m.quantity} (${m.reason})`
            : m.kind === 'design'
              ? `New design${m.reason ? ` (${m.reason})` : ''}`
              : 'Agreement ended';

function AgreementDialog({
  ledger,
  item,
  busy,
  error,
  onClose,
  onSave,
}: {
  ledger: Ledger;
  item: PartnerItem | null;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (customer: Customer, service: Service, values: Record<string, unknown>) => Promise<void>;
}) {
  const formId = useId();
  // Partner items are fixed-price services (not shelf items, templates or custom prices).
  const services = ledger.services.filter(
    (s) => !s.archived && !s.shelfItem && !s.customPrice && !s.private && !(s.priceTiers ?? []).length,
  );
  const [customerId, setCustomerId] = useState(item?.customerId ?? '');
  const [serviceId, setServiceId] = useState(item?.id ?? '');
  const taken = new Set((ledger.partnerItems ?? []).filter((p) => p.id !== item?.id).map((p) => p.id));
  return (
    <Modal
      title={item ? 'Partner agreement' : 'Add stock agreement'}
      busy={busy}
      onClose={onClose}
      footer={
        <DialogActions form={formId} busy={busy} onCancel={onClose}>
          Save agreement
        </DialogActions>
      }
    >
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      <form
        id={formId}
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const customer = ledger.customers.find((c) => c.id === customerId);
          const service = ledger.services.find((s) => s.id === serviceId);
          if (!customer || !service) return;
          void onSave(customer, service, {
            agreedStock: Math.round(Number(f.get('agreedStock'))),
            refillAt: Math.round(Number(f.get('refillAt'))),
            batchSize: Math.round(Number(f.get('batchSize'))),
            endRule: String(f.get('endRule')),
            collectRule: String(f.get('collectRule')),
            refillPrompt: String(f.get('refillPrompt')),
            costTiming: String(f.get('costTiming')),
            reviewOn: String(f.get('reviewOn') ?? '') || null,
            notes: String(f.get('notes') ?? ''),
          });
        }}
      >
        <label>
          Partner
          <SearchSelect
            label="Partner"
            required
            disabled={!!item}
            value={customerId}
            onChange={setCustomerId}
            placeholder="Choose a customer"
            options={ledger.customers
              .filter((c) => !c.archived)
              .map((c) => ({ value: c.id, label: customerInfo(c.name), keywords: c.name + ' ' + c.phone }))}
          />
        </label>
        <label>
          Stock item (dedicated service)
          <SearchSelect
            label="Item"
            required
            disabled={!!item}
            value={serviceId}
            onChange={setServiceId}
            placeholder="Choose a service"
            options={services
              .filter(
                (s) =>
                  !taken.has(s.id) && (!s.production?.partnerOf || s.production.partnerOf === customerId),
              )
              .map((s) => ({ value: s.id, label: s.description + ' · ' + currency(s.price) }))}
          />
          <small>
            Its price is the fixed price; its own steps (Services) leave out stages like Design. Its materials
            are taken in production, when they are confirmed.
          </small>
        </label>
        <label>
          Agreed stock
          <input name="agreedStock" type="number" min="0" required defaultValue={item?.agreedStock ?? 200} />
        </label>
        <label>
          Refill when below
          <input name="refillAt" type="number" min="0" required defaultValue={item?.refillAt ?? 80} />
        </label>
        <label>
          Best batch size
          <input name="batchSize" type="number" min="1" required defaultValue={item?.batchSize ?? 250} />
        </label>
        <label>
          If the agreement ends, the stock left is
          <SearchSelect
            label="If the agreement ends"
            name="endRule"
            defaultValue={item?.endRule ?? 'partnerPays'}
            options={END_RULES.map(([value, label]) => ({ value, label }))}
          />
        </label>
        <label>
          Collecting
          <SearchSelect
            label="Collecting"
            name="collectRule"
            defaultValue={item?.collectRule ?? 'together'}
            options={[
              { value: 'together', label: 'All together' },
              { value: 'parts', label: 'The ready part first, the rest later' },
            ]}
          />
        </label>
        <label>
          When stock gets low
          <SearchSelect
            label="When stock gets low"
            name="refillPrompt"
            defaultValue={item?.refillPrompt ?? 'ask'}
            options={[
              { value: 'ask', label: 'Ask to prepare more' },
              { value: 'auto', label: 'Prepare a batch' },
              { value: 'never', label: 'Do nothing' },
            ]}
          />
        </label>
        <label>
          Cost of stock made in advance counts
          <SearchSelect
            label="Cost counts"
            name="costTiming"
            defaultValue={item?.costTiming ?? 'used'}
            options={[
              { value: 'used', label: 'When the materials are used' },
              { value: 'sold', label: 'When it is sold' },
            ]}
          />
        </label>
        <label>
          Price review date (optional)
          <input name="reviewOn" type="date" defaultValue={item?.reviewOn ?? ''} />
        </label>
        <label>
          Notes (requirements, artwork link)
          <textarea name="notes" maxLength={1000} defaultValue={item?.notes ?? ''} />
        </label>
      </form>
    </Modal>
  );
}

function NumberDialog({
  title,
  label,
  start,
  action,
  reason = false,
  note,
  busy,
  error,
  onClose,
  onSave,
}: {
  title: string;
  label?: string;
  start?: number;
  action: string;
  reason?: boolean;
  note?: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (quantity: number, reason: string) => Promise<void>;
}) {
  const formId = useId();
  return (
    <Modal
      title={title}
      busy={busy}
      onClose={onClose}
      footer={
        <DialogActions form={formId} busy={busy} onCancel={onClose}>
          {action}
        </DialogActions>
      }
    >
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      <form
        id={formId}
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void onSave(Math.round(Number(f.get('quantity') ?? 0)), String(f.get('reason') ?? '').trim());
        }}
      >
        {label && (
          <label>
            {label}
            <input name="quantity" type="number" min="0" required defaultValue={start} />
          </label>
        )}
        {reason && (
          <label>
            Reason
            <input name="reason" maxLength={200} required />
          </label>
        )}
      </form>
      {note && <p className="muted">{note}</p>}
    </Modal>
  );
}

function EndDialog({
  item,
  title,
  busy,
  error,
  onClose,
  onSave,
}: {
  item: PartnerItem;
  title: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (endRule: string) => Promise<void>;
}) {
  const formId = useId();
  const [rule, setRule] = useState<string>(item.endRule);
  return (
    <Modal
      title={`End: ${title}`}
      busy={busy}
      onClose={onClose}
      footer={
        <DialogActions form={formId} busy={busy} onCancel={onClose}>
          End agreement
        </DialogActions>
      }
    >
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(rule);
        }}
      >
        <label>
          The {item.onHand} left in stock
          <SearchSelect
            label="The stock left"
            value={rule}
            onChange={setRule}
            options={END_RULES.map(([value, label]) => ({ value, label }))}
          />
        </label>
      </form>
      <p className="muted">
        The agreement's choice is selected. Record the money (a sale to the partner, or the write-off) as
        usual.
      </p>
    </Modal>
  );
}
