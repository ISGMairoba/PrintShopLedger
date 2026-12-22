import { currency, useAmountsHidden } from './screen-money';
import { customersHidden } from './customer-privacy.mjs';
import Icon from './Icon';
import ToolbarActions from './ToolbarActions';
import { useFeedbackMessage } from './Feedback';
import { useEffect, useState } from 'react';
import CheckoutEditor from './CheckoutEditor';
import Modal from './Modal';
import { applyEvent } from './domain.mjs';
import { resolveMaterialState } from './material-conflicts.mjs';
import { resolveServiceState } from './service-conflicts.mjs';
import { resolveCustomerState } from './customer-conflicts.mjs';
import { resolveExpenseState } from './expense-conflicts.mjs';
import { listRemoteConflicts, getRemoteConflict, resolveRemoteConflict, type RemoteConflict } from './cloud';
import type { Ledger, LedgerEvent, CheckoutRecord } from './types';
import { renameActive } from './Words';
import { alphabetical } from './alphabetical.mjs';
type Review = { conflict: RemoteConflict; ledger: Ledger; token: string };
const fieldLabel = (key: string) =>
  renameActive(
    {
      requireSize: 'Requires size',
      creditLimit: 'Credit limit',
      productionStatus: 'Job stage',
      measurementUnit: 'Measurement unit',
      available: 'Available quantity',
    }[key] ?? key.charAt(0).toUpperCase() + key.slice(1),
  );
const fieldValue = (key: string, value: unknown) =>
  ['price', 'amount', 'creditLimit'].includes(key)
    ? currency(Number(value))
    : typeof value === 'boolean'
      ? value
        ? 'Yes'
        : 'No'
      : String(value);
const date = (v: string) => new Date(v).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' });
const summary = (event: LedgerEvent) =>
  event.kind === 'checkout.completed'
    ? renameActive(`${event.data.jobs.length} job(s)`) + ` · ${currency(event.data.total)}`
    : event.kind.startsWith('customer.') && customersHidden()
      ? 'Customer change'
      : ('description' in event.data ? event.data.description : undefined) ||
        ('name' in event.data ? event.data.name : undefined) ||
        event.kind.replaceAll('.', ' ');
function Affected({ source, ledger }: { source: LedgerEvent; ledger: Ledger }) {
  const reference = (id: string) => id.slice(0, 8);
  if (source.kind === 'checkout.completed')
    return (
      <ul>
        {source.data.jobs.map((job) => (
          <li key={job.id}>
            {job.service} · {currency(job.amount)} · #{reference(job.id)}
          </li>
        ))}
        <li>Cash received · {currency(source.data.cashReceived)}</li>
      </ul>
    );
  if (
    source.kind === 'material.stock_added' ||
    source.kind === 'material.stock_set' ||
    source.kind === 'material.split'
  ) {
    const d = source.data;
    const material = (id: string) => ledger.materials.find((m) => m.id === id)?.name ?? '#' + reference(id);
    return (
      <ul>
        <li>
          {material(d.id)} ·{' '}
          {source.kind === 'material.stock_added'
            ? '+' + (d.quantity ?? '')
            : source.kind === 'material.stock_set'
              ? 'Set to ' + d.available
              : 'Split / join ' + (d.quantity ?? '')}
        </li>
        {d.toId && <li>{material(d.toId)}</li>}
      </ul>
    );
  }
  const ids: string[] =
    'jobIds' in source.data && source.data.jobIds?.length
      ? source.data.jobIds
      : [source.data.id ?? source.id];
  return (
    <ul>
      {ids.map((id) => (
        <li key={id}>
          {source.kind.split('.')[0]} #{reference(id)}
        </li>
      ))}
    </ul>
  );
}
export default function ConflictInbox({
  ledger,
  scope,
  shopId,
  online,
  onChanged,
  canConfigureAccounts = false,
}: {
  ledger: Ledger;
  canConfigureAccounts?: boolean;
  scope: string;
  shopId: string;
  online: boolean;
  onChanged: () => void;
}) {
  useAmountsHidden();
  const [drop, setDrop] = useState<{ conflict: RemoteConflict; token: string } | null>(null);
  async function prepareDrop(id: string) {
    setBusy(true);
    setError('');
    try {
      const next = await getRemoteConflict(scope, shopId, id, true);
      if (next.conflict.status !== 'pending') throw Error('Already reviewed. Refresh the inbox.');
      setReason('');
      setDrop(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  async function confirmDrop() {
    if (!drop || busy || !reason.trim()) return;
    setBusy(true);
    setError('');
    try {
      await resolveRemoteConflict(scope, shopId, drop.conflict.event_id, drop.token, [], reason.trim());
      setDrop(null);
      await refresh();
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  const [items, setItems] = useState<RemoteConflict[]>([]),
    [review, setReview] = useState<Review | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useFeedbackMessage('error'),
    [reason, setReason] = useState(''),
    [checkout, setCheckout] = useState(false),
    [history, setHistory] = useState(false),
    [materialId, setMaterialId] = useState<string | null>(null);
  async function refresh() {
    if (!online) return;
    try {
      setItems(await listRemoteConflicts(scope, shopId));
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }
  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!online) return;
      try {
        const rows = await listRemoteConflicts(scope, shopId);
        if (active) setItems(rows);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      }
    };
    void run();
    const timer = setInterval(() => void run(), 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [scope, shopId, online]);
  async function open(id: string) {
    setBusy(true);
    setError('');
    try {
      const next = await getRemoteConflict(scope, shopId, id);
      if (!next.ledger) throw Error('Missing review data.');
      setReview(next);
      const d = next.conflict.source.data;
      setMaterialId(
        'materialId' in d
          ? (d.materialId ?? null)
          : (next.ledger.services.find((item) => item.id === d.id)?.materialId ?? null),
      );
      setReason('');
      setCheckout(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  async function resolve(events: LedgerEvent[]) {
    if (!review || busy) return;
    setBusy(true);
    setError('');
    try {
      await resolveRemoteConflict(scope, shopId, review.conflict.event_id, review.token, events, reason);
      setReview(null);
      setCheckout(false);
      await refresh();
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      throw cause;
    } finally {
      setBusy(false);
    }
  }
  function reapply() {
    if (!review) return;
    const { source } = review.conflict,
      cloud = review.ledger,
      now = new Date().toISOString(),
      makeId = () => crypto.randomUUID();
    let state = { ledger: cloud, pending: [source] };
    const family = source.kind.split('.')[0];
    // Build the desired record from the original command; the resolution helpers validate current versions.
    if (family === 'customer' || family === 'service') {
      const collection = family === 'customer' ? 'customers' : 'services';
      const current = cloud[collection].find((item) => item.id === source.data.id);
      state = {
        ...state,
        ledger: {
          ...cloud,
          [collection]: [
            ...cloud[collection].filter((item) => item.id !== source.data.id),
            { ...current, ...source.data },
          ],
        },
      };
    }
    if (family === 'material')
      return resolveMaterialState(state, cloud, source.data.id, 'local', makeId, now).pending;
    if (family === 'service')
      return resolveServiceState(state, cloud, source.data.id, 'local', materialId, makeId, now).pending;
    if (family === 'customer')
      return resolveCustomerState(state, cloud, source.data.id, 'local', makeId, now).pending;
    if (family === 'expense')
      return resolveExpenseState(state, cloud, source.data.id, 'local', makeId()).pending;
    if (
      source.kind === 'job.due_changed' ||
      source.kind.startsWith('payee.') ||
      ['account.created', 'account.updated', 'account.archived', 'account.restored'].includes(source.kind)
    ) {
      const rows = source.kind.startsWith('payee.') ? cloud.payees : cloud.moneyAccounts;
      const current = (rows ?? []).find((item) => item.id === source.data.id);
      const event = {
        ...source,
        id: makeId(),
        data: {
          ...source.data,
          baseVersion: current?.version,
          modifiedAt: now,
          ...(source.kind === 'job.due_changed'
            ? {
                expectedDueDates: Object.fromEntries(
                  cloud.jobs
                    .filter((j) => (source.data.jobIds ?? []).includes(j.id))
                    .map((j) => [j.id, j.dueAt ?? '']),
                ),
              }
            : {}),
        },
      };
      applyEvent(cloud, event);
      return [event];
    }
    if (source.kind === 'job.status_changed') {
      const current = cloud.jobs.find((job) => job.id === source.data.id);
      if (!current) throw Error('Job is no longer available.');
      const event = {
        ...source,
        id: makeId(),
        data: { ...source.data, baseVersion: current.version ?? 1, modifiedAt: now },
      };
      applyEvent(cloud, event);
      return [event];
    }
    throw Error('Open the checkout review to retain this sale.');
  }
  const current = review
    ? review.conflict.source.kind.startsWith('material.')
      ? review.ledger.materials.find((x) => x.id === review.conflict.source.data.id)
      : review.conflict.source.kind.startsWith('customer.')
        ? review.ledger.customers.find((x) => x.id === review.conflict.source.data.id)
        : review.conflict.source.kind.startsWith('service.')
          ? review.ledger.services.find((x) => x.id === review.conflict.source.data.id)
          : review.conflict.source.kind.startsWith('expense.')
            ? review.ledger.expenses.find((x) => x.id === review.conflict.source.data.id)
            : review.ledger.jobs.find((x) => x.id === review.conflict.source.data.id)
    : null;
  const visible = items.filter((item) => history || item.status === 'pending');
  return (
    <section className="panel">
      <div className="toolbar">
        <h2>Conflict inbox</h2>
        <label className="check-label">
          <input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} />
          Show resolved reviews
        </label>
        <ToolbarActions>
          <button className="secondary" disabled={!online || busy} onClick={() => void refresh()}>
            <Icon name="sync" /> Refresh inbox
          </button>
        </ToolbarActions>
      </div>
      <p>
        Review work sent by other devices. Sales stay attributed to the original cashier. Decisions apply only
        while the reviewed records are unchanged.
      </p>
      {!online && <p className="notice">Connect to review conflicts.</p>}
      {error && !review && !drop && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      {!visible.length && (
        <div className="empty">
          <h2>All clear</h2>
          <p>No conflicts awaiting review.</p>
        </div>
      )}
      {visible.map((item) => (
        <article
          key={item.event_id}
          className={`notice ${item.status === 'pending' ? 'notice-warning' : 'notice-success'}`}
        >
          <strong>{summary(item.source)}</strong>
          <p>
            {item.actor_label || 'Staff'} · {date(item.submitted_at)} ·{' '}
            {item.status === 'pending' ? 'Review required' : 'Resolved'}
          </p>
          <p>{item.message}</p>
          <Affected source={item.source} ledger={ledger} />
          <small>Request #{item.event_id.slice(0, 8)}</small>
          {item.status === 'pending' ? (
            <div className="actions">
              <button disabled={!online || busy} onClick={() => void open(item.event_id)}>
                <Icon name="details" /> Review conflict
              </button>
              <button
                className="secondary"
                disabled={!online || busy}
                onClick={() => void prepareDrop(item.event_id)}
              >
                Drop pending change
              </button>
            </div>
          ) : (
            <p>
              {item.decision === 'business' ? 'Dropped · Business copy kept' : 'Reviewed changes applied'}
              <br />
              Reviewed by {item.reviewer_label} · {item.resolved_at && date(item.resolved_at)}
              <br />
              {item.reason}
            </p>
          )}
        </article>
      ))}
      {drop && (
        <Modal
          title="Drop pending change?"
          busy={busy}
          onClose={() => setDrop(null)}
          footer={
            <>
              <button className="secondary" disabled={busy} onClick={() => setDrop(null)}>
                Cancel
              </button>
              <button
                className="danger"
                disabled={!online || busy || !reason.trim()}
                onClick={() => void confirmDrop()}
              >
                Confirm drop
              </button>
            </>
          }
        >
          <p>
            {drop.conflict.actor_label} · {date(drop.conflict.submitted_at)} · #
            {drop.conflict.event_id.slice(0, 8)}
          </p>
          <strong>{summary(drop.conflict.source)}</strong>
          <Affected source={drop.conflict.source} ledger={ledger} />
          <p>
            This entire request will be closed without applying it. Existing business records stay unchanged.
            Check for another copy first. This decision cannot be undone.
          </p>
          <label>
            Reason for dropping
            <textarea required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          {error && (
            <p role="alert" className="notice notice-error">
              {error}
            </p>
          )}
        </Modal>
      )}
      {review && !checkout && (
        <Modal title="Remote conflict review" wide busy={busy} onClose={() => setReview(null)}>
          <p>{review.conflict.message}</p>
          <p>{summary(review.conflict.source)}</p>
          {current && (
            <div className="notice">
              <strong>Current business values</strong>
              {Object.entries(current)
                .filter(([key]) =>
                  [
                    'name',
                    'description',
                    'available',
                    'measurementUnit',
                    'requireSize',
                    'price',
                    'archived',
                    'creditLimit',
                    'productionStatus',
                    'category',
                    'amount',
                    'voided',
                  ].includes(key),
                )
                .map(([key, value]) => (
                  <p key={key}>
                    {fieldLabel(key)}: {fieldValue(key, value)}
                  </p>
                ))}
            </div>
          )}
          <div className="notice">
            <strong>Pending device values</strong>
            {Object.entries(review.conflict.source.data)
              .filter(([key]) =>
                [
                  'name',
                  'description',
                  'available',
                  'quantity',
                  'measurementUnit',
                  'requireSize',
                  'price',
                  'creditLimit',
                  'status',
                  'category',
                  'amount',
                  'reason',
                ].includes(key),
              )
              .map(([key, value]) => (
                <p key={key}>
                  {fieldLabel(key)}: {fieldValue(key, value)}
                </p>
              ))}
          </div>
          {review.conflict.source.kind.startsWith('service.') && (
            <label>
              {renameActive('Reviewed base material')}
              <select
                disabled={busy}
                aria-label={renameActive('Reviewed base material')}
                value={materialId ?? ''}
                onChange={(e) => setMaterialId(e.target.value || null)}
              >
                <option value="">{renameActive('No material — service only')}</option>
                {alphabetical(
                  review.ledger.materials.filter((item) => !item.archived),
                  (item) => item.name,
                ).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Review reason
            <textarea
              disabled={busy}
              aria-label="Review reason"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {error && (
            <p className="notice notice-error" role="alert">
              {error}{' '}
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void open(review.conflict.event_id)}
              >
                <Icon name="sync" /> Reload review
              </button>
            </p>
          )}
          {review.conflict.source.kind === 'checkout.completed' ? (
            <div className="material-actions">
              <button disabled={!online || busy || !reason.trim()} onClick={() => setCheckout(true)}>
                <Icon name="details" /> Review sale and stock
              </button>
              {/* A sale already recorded another way (a duplicate) is not recorded; the reason is kept. */}
              <button
                className="secondary danger-text"
                disabled={!online || busy || !reason.trim()}
                onClick={() => void resolve([]).catch(() => {})}
              >
                <Icon name="close" /> Discard: do not record this sale
              </button>
            </div>
          ) : (
            <div className="material-actions">
              {[
                'account.reconciled',
                'account.assigned',
                'account.transferred',
                'account.money_moved',
                'account.entry_corrected',
                'account.visibility_changed',
              ].includes(review.conflict.source.kind) && (
                <p>
                  Keep the business version, then reopen Accounts to review the current balance before
                  recording this movement again.
                </p>
              )}
              <button
                disabled={
                  !online ||
                  busy ||
                  !reason.trim() ||
                  (!canConfigureAccounts &&
                    ['account.created', 'account.updated'].includes(review.conflict.source.kind)) ||
                  [
                    'account.reconciled',
                    'account.assigned',
                    'account.transferred',
                    'account.money_moved',
                    'account.entry_corrected',
                    'account.visibility_changed',
                  ].includes(review.conflict.source.kind)
                }
                onClick={async () => {
                  try {
                    await resolve(reapply());
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : String(cause));
                  }
                }}
              >
                <Icon name="restore" /> Reapply pending operation
              </button>
              <button
                className="secondary"
                disabled={!online || busy || !reason.trim()}
                onClick={() => void resolve([]).catch(() => {})}
              >
                <Icon name="sync" /> Keep business version
              </button>
            </div>
          )}
        </Modal>
      )}
      {review && checkout && review.conflict.source.kind === 'checkout.completed' && (
        <CheckoutEditor
          key={review.conflict.event_id}
          ledger={review.ledger}
          initialCheckout={review.conflict.source.data}
          actor={{ id: review.conflict.actor_id, label: review.conflict.source.data.createdByLabel }}
          busy={busy}
          onClose={() => setCheckout(false)}
          onReceipt={() => {}}
          paymentOnly={!review.conflict.source.data.jobs.length}
          onSave={async (event) => {
            await resolve([event]);
            return event.data as CheckoutRecord;
          }}
        />
      )}
    </section>
  );
}
