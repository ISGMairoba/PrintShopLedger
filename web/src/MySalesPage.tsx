import { money } from './domain.mjs';
import { currency } from './screen-money';
import { useDateFilter } from './PeriodFilter';
import { inPeriod } from './dashboard.mjs';
import { useFeedbackMessage } from './Feedback';
import { paymentName } from './business-options.mjs';
import { useId, useState } from 'react';
import Icon from './Icon';
import ToolbarActions from './ToolbarActions';
import Modal from './Modal';
import DialogActions from './DialogActions';
import CurrencyInput from './CurrencyInput';
import ResponsiveTable from './ResponsiveTable';
import { SortHeader, useTableSort } from './TableSort';
import { myTransactions, drawerSnapshot, salesSummary, saleDescription } from './my-sales.mjs';
import type { Ledger, CheckoutRecord, DrawerClosing, DrawerCommand, SaleAdjustment } from './types';
import { useWords } from './Words';
type Props = {
  ledger: Ledger;
  userId: string;
  username: string;
  name: string;
  ready: boolean;
  busy: boolean;
  online: boolean;
  demo: boolean;
  pending: number;
  onReceipt: (record: CheckoutRecord) => void;
  onHandover: (command: DrawerCommand) => Promise<void>;
};
const date = (value: string) => new Date(value).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' });
export default function MySalesPage({
  ledger,
  userId,
  username,
  name,
  ready,
  busy,
  online,
  demo,
  pending,
  onReceipt,
  onHandover,
}: Props) {
  const { w } = useWords();
  const dates = useDateFilter('mySales');
  const handoverFormId = useId();
  const [query, setQuery] = useState(''),
    [status, setStatus] = useState('open'),
    [history, setHistory] = useState(false);
  const [closing, setClosing] = useState<string | null>(null),
    [details, setDetails] = useState<DrawerClosing | null>(null),
    [error, setError] = useFeedbackMessage('error'),
    [count, setCount] = useState('');
  const sorting = useTableSort<CheckoutRecord>('date', 'desc'),
    drawerSort = useTableSort<DrawerClosing>('date', 'desc');
  const snapshot = drawerSnapshot(ledger, userId),
    openIds = new Set(snapshot.checkoutIds);
  const records = sorting.sortRows(
    myTransactions(ledger, userId, true).filter(
      (r: CheckoutRecord) =>
        inPeriod(r.createdAt, dates.period) &&
        (status === 'all' || (status === 'open' ? openIds.has(r.id) : !openIds.has(r.id))) &&
        [
          r.id,
          r.customerSnapshot.name,
          r.customerSnapshot.phone,
          saleDescription(r),
          paymentName(r),
          r.cashReceived / 100,
          r.total / 100,
          r.reference,
          r.createdAt,
        ]
          .join(' ')
          .toLowerCase()
          .includes(query.toLowerCase()),
    ),
    {
      id: (r) => r.id,
      customer: (r) => r.customerSnapshot.name,
      description: saleDescription,
      sales: (r) => r.total,
      received: (r) => r.cashReceived,
      wallet: (r) => r.walletUsed,
      method: paymentName,
      date: (r) => Date.parse(r.createdAt),
      status: (r) => (openIds.has(r.id) ? 'Open' : 'Closed'),
    },
  );
  const summary = salesSummary(records);
  const drawers = drawerSort.sortRows(
    ledger.drawerClosings.filter(
      (d) =>
        (d.fromUserId === userId || d.toUserId === userId) &&
        inPeriod(d.closedAt, dates.period) &&
        [d.id, d.fromUserLabel, d.toUserLabel, (d.countedCash ?? 0) / 100, d.note, d.closedAt]
          .join(' ')
          .toLowerCase()
          .includes(query.toLowerCase()),
    ),
    {
      id: (d) => d.id,
      date: (d) => Date.parse(d.closedAt),
      from: (d) => d.fromUserLabel,
      to: (d) => d.toUserLabel,
      expected: (d) => d.expectedCash,
      counted: (d) => d.countedCash ?? -1,
      difference: (d) => d.difference ?? 0,
    },
  );
  let difference: number | null = null;
  try {
    difference = money(count) - snapshot.expectedCash;
  } catch {}
  return (
    <>
      <div className="stats">
        <article>
          <span>
            <Icon name="payments" /> Cash received
          </span>
          <strong>{currency(summary.cash)}</strong>
          <small>Corrected recorded cash in the displayed transactions</small>
        </article>
        <article>
          <span>Total money received</span>
          <strong>{currency(summary.collected)}</strong>
          <small>
            POS {currency(summary.pos)} · Transfer {currency(summary.transfer)} · Wallet used{' '}
            {currency(summary.walletUsed)}
          </small>
        </article>
        <article>
          <span>Customers served</span>
          <strong>{summary.customers.length}</strong>
          <small>
            {w('New jobs')}: {currency(summary.sales)} · {records.length} transactions
          </small>
        </article>
      </div>
      <section className="panel">
        <div className="toolbar">
          <input
            aria-label="Search my sales"
            placeholder="Search customer, transaction, amount or method"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {dates.button}
          <select aria-label="My sales status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="open">Unclosed</option>
            <option value="closed">Closed</option>
            <option value="all">All transactions</option>
          </select>
          <ToolbarActions>
            <button className="secondary" onClick={() => setHistory((v) => !v)}>
              <Icon name="history" /> {history ? 'Transactions' : 'Drawer history'}
            </button>
            <button
              disabled={!ready || busy || !online || demo}
              onClick={() => {
                setClosing(crypto.randomUUID());
                setCount('');
                setError('');
              }}
            >
              <Icon name="drawer" /> Close drawer
            </button>
          </ToolbarActions>
        </div>
        {dates.panel}
        {demo && (
          <p className="drawer-info">
            Sign in to a business to verify both users and record a drawer handover.
          </p>
        )}
        {snapshot.corrections.length > 0 && (
          <section className="panel">
            <h3>Unclosed payment corrections</h3>
            {snapshot.corrections.map((r: SaleAdjustment) => (
              <p key={r.id}>
                Cash effect {currency(r.cashDelta ?? 0)} · {r.reason}
                <small>
                  Approved by {r.changedByLabel} · {date(r.changedAt)}
                </small>
              </p>
            ))}
          </section>
        )}
        {snapshot.refunds.length > 0 && (
          <section className="panel">
            <h3>Unclosed refunds from your drawer</h3>
            {snapshot.refunds.map((r: SaleAdjustment) => (
              <p key={r.id}>
                {ledger.customers.find((c) => c.id === r.customerId)?.name} · {currency(r.refundAmount)} ·{' '}
                {paymentName(r)}
                <small>
                  {r.reason} · {date(r.changedAt)}
                </small>
              </p>
            ))}
          </section>
        )}
        {!online && (
          <p className="drawer-info">
            Your saved sales remain available. Connect to verify both users and close the drawer.
          </p>
        )}
        {!ready ? (
          <p className="empty">Loading your sales…</p>
        ) : history ? (
          <div className="table-wrap">
            <ResponsiveTable
              columns={[
                { index: 0, label: 'Handover', details: [2] },
                { index: 1, label: 'Cash' },
                { index: 3, label: 'Actions' },
              ]}
              extraSortOptions={[
                { key: 'id', label: 'Closing ID' },
                { key: 'to', label: 'Received by' },
                { key: 'expected', label: 'Expected cash' },
                { key: 'difference', label: 'Difference' },
              ]}
            >
              <table>
                <thead>
                  <tr>
                    <SortHeader label="Handover" column="from" sort={drawerSort} />
                    <SortHeader label="Counted cash" column="counted" sort={drawerSort} />
                    <SortHeader label="Date" column="date" sort={drawerSort} />
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {drawers.map((d) => (
                    <tr key={d.id}>
                      <td>
                        {d.autoClosed
                          ? `${d.fromUserLabel} · closed automatically`
                          : `${d.fromUserLabel} → ${d.toUserLabel}`}
                        <small className="record-id">{d.id.slice(0, 8).toUpperCase()}</small>
                        {d.autoClosed && (
                          <small>
                            {d.reviewStatus === 'reviewed'
                              ? `Reviewed by ${d.reviewedByLabel}`
                              : 'Waiting for an Admin to review'}
                          </small>
                        )}
                      </td>
                      <td className="cell-fit">
                        {d.countedCash === null ? 'Not counted' : currency(d.countedCash)}
                        <small>Expected: {currency(d.expectedCash)}</small>
                        {d.difference !== null && <small>Difference: {currency(d.difference)}</small>}
                      </td>
                      <td className="cell-fit">{date(d.closedAt)}</td>
                      <td>
                        <button className="text-button" onClick={() => setDetails(d)}>
                          <Icon name="details" /> Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ResponsiveTable>
            {!drawers.length && (
              <div className="empty">
                <h2>No drawer handovers</h2>
                <p>Closed drawers appear here.</p>
              </div>
            )}
          </div>
        ) : (
          <div className="table-wrap">
            <ResponsiveTable
              columns={[
                { index: 0, label: 'Transaction', details: [2, 3] },
                { index: 1, label: w('New jobs') },
                { index: 4, label: 'Actions' },
              ]}
              labels={{ 2: 'Drawer', 3: 'Date' }}
              extraSortOptions={[
                { key: 'id', label: 'Transaction ID' },
                { key: 'customer', label: 'Customer' },
                { key: 'received', label: 'Money received' },
                { key: 'wallet', label: 'Wallet used' },
                { key: 'method', label: 'Method' },
              ]}
            >
              <table>
                <thead>
                  <tr>
                    <SortHeader label="Transaction" column="description" sort={sorting} />
                    <SortHeader label={w('New jobs')} column="sales" sort={sorting} />
                    <SortHeader label="Drawer" column="status" sort={sorting} />
                    <SortHeader label="Date" column="date" sort={sorting} />
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{saleDescription(r)}</strong>
                        <small>
                          {r.customerSnapshot.name}
                          {r.customerSnapshot.phone ? ` · ${r.customerSnapshot.phone}` : ''}
                        </small>
                        <small className="record-id">{r.id.slice(0, 8).toUpperCase()}</small>
                      </td>
                      <td className="cell-fit">
                        {currency(r.total)}
                        <small>
                          Received: {currency(r.cashReceived)} · {paymentName(r)}
                        </small>
                        {r.walletUsed > 0 && <small>Wallet used: {currency(r.walletUsed)}</small>}
                      </td>
                      <td className="cell-fit">
                        <span className={`badge ${openIds.has(r.id) ? 'unpaid' : 'paid'}`}>
                          {openIds.has(r.id) ? 'Open' : 'Closed'}
                        </span>
                      </td>
                      <td className="cell-fit">{date(r.createdAt)}</td>
                      <td>
                        <button className="text-button" onClick={() => onReceipt(r)}>
                          <Icon name="details" /> Receipt
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ResponsiveTable>
            {!records.length && (
              <div className="empty">
                <h2>No transactions</h2>
                <p>No matching transactions for your account.</p>
              </div>
            )}
          </div>
        )}
      </section>
      {closing && (
        <Modal
          title="Close drawer"
          wide
         
          busy={busy}
          onClose={() => setClosing(null)}
          footer={
            <DialogActions
              form={handoverFormId}
              busy={busy}
              disabled={!online}
              onCancel={() => setClosing(null)}
            >
              Close drawer and switch user
            </DialogActions>
          }
        >
          <p>
            Hand over <strong>{name}</strong>’s drawer to another user. All {snapshot.records.length} unclosed
            transactions will be included, regardless of the list filters.
          </p>
          <div className="checkout-summary">
            <p>
              Opening cash <strong>{currency(snapshot.openingCash)}</strong>
            </p>
            <p>
              Cash collected <strong>{currency(snapshot.cash)}</strong>
            </p>
            <p>
              Payment cash corrections <strong>{currency(snapshot.cashCorrection)}</strong>
            </p>
            <p>
              Cash refunded <strong>{currency(snapshot.cashRefunded)}</strong>
            </p>
            <p>
              Total refunds <strong>{currency(snapshot.totalRefunded)}</strong>
            </p>
            <p>
              Expected drawer cash <strong>{currency(snapshot.expectedCash)}</strong>
            </p>
            <p>
              POS / Transfer{' '}
              <strong>
                {currency(snapshot.pos)} / {currency(snapshot.transfer)}
              </strong>
            </p>
            <p>
              Total money collected <strong>{currency(snapshot.collected)}</strong>
            </p>
          </div>
          {pending > 0 && (
            <p className="notice">Pending sales will be synced before the handover is recorded.</p>
          )}
          {error && (
            <p role="alert" className="notice">
              {error}
            </p>
          )}
          <form
            id={handoverFormId}
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              setError('');
              const form = new FormData(e.currentTarget);
              try {
                await onHandover({
                  id: closing,
                  currentPassword: String(form.get('currentPassword')),
                  nextUsername: String(form.get('nextUsername')).trim(),
                  nextPassword: String(form.get('nextPassword')),
                  countedCash: money(count),
                  checkoutIds: snapshot.checkoutIds,
                  refundIds: snapshot.refundIds,
                  openingId: snapshot.openingId,
                  note: String(form.get('note') ?? '').trim(),
                });
                setClosing(null);
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : String(cause));
              }
            }}
          >
            <fieldset disabled={busy}>
              <div className="form-grid">
                <label>
                  Current username
                  <input value={username} readOnly autoComplete="off" />
                </label>
                <label>
                  Current user password
                  <input name="currentPassword" type="password" autoComplete="off" required />
                </label>
                <label>
                  Receiving username
                  <input name="nextUsername" autoComplete="off" maxLength={40} required />
                </label>
                <label>
                  Receiving user password
                  <input name="nextPassword" type="password" autoComplete="off" required />
                </label>
                <label>
                  Cash counted / handed over (₦)
                  <CurrencyInput value={count} onValueChange={setCount} required />
                </label>
                <label>
                  Handover note
                  <input name="note" maxLength={500} placeholder="Optional discrepancy or handover note" />
                </label>
              </div>
              {difference !== null && (
                <p className={difference ? 'notice notice-warning' : 'muted'} role="status">
                  Difference: <strong>{currency(difference)}</strong>
                  {difference < 0
                    ? ' — cash shortage'
                    : difference > 0
                      ? ' — cash surplus'
                      : ' — matches expected cash'}
                </p>
              )}
              <label className="check-label">
                <input type="checkbox" required /> Both users confirm the counted cash and handover.
              </label>
            </fieldset>
          </form>
        </Modal>
      )}
      {details && (
        <Modal title={`Drawer ${details.id.slice(0, 8).toUpperCase()}`} onClose={() => setDetails(null)}>
          <p>
            Closed by: {details.fromUserLabel}
            <br />
            Received by: {details.toUserLabel}
            <br />
            Closed at: {date(details.closedAt)}
          </p>
          <div className="checkout-summary">
            <p>
              Opening cash <strong>{currency(details.openingCash)}</strong>
            </p>
            <p>
              Cash collected <strong>{currency(details.cashCollected)}</strong>
            </p>
            <p>
              Payment cash corrections <strong>{currency(details.cashCorrection ?? 0)}</strong>
            </p>
            <p>
              Cash refunded <strong>{currency(details.cashRefunded ?? 0)}</strong>
            </p>
            <p>
              Total refunds <strong>{currency(details.totalRefunded ?? 0)}</strong>
            </p>
            <p>
              Expected cash <strong>{currency(details.expectedCash)}</strong>
            </p>
            <p>
              Counted cash{' '}
              <strong>{details.countedCash === null ? 'Not counted' : currency(details.countedCash)}</strong>
            </p>
            <p>
              Difference <strong>{details.difference === null ? '—' : currency(details.difference)}</strong>
            </p>
            {details.autoClosed && (
              <p>
                Closed automatically
                <strong>
                  {details.reviewStatus === 'reviewed'
                    ? `Reviewed by ${details.reviewedByLabel}${details.reviewNote ? ` · ${details.reviewNote}` : ''}`
                    : 'Waiting for review'}
                </strong>
              </p>
            )}
            <p>
              All collections <strong>{currency(details.totalCollected)}</strong>
            </p>
            <p>
              {w('New job sales')} <strong>{currency(details.jobSales)}</strong>
            </p>
          </div>
          {ledger.saleAdjustments.some((a) => a.historicalClosingId === details.id) && (
            <section className="panel">
              <h3>Corrections after handover</h3>
              {ledger.saleAdjustments
                .filter((a) => a.historicalClosingId === details.id)
                .map((a) => (
                  <p key={a.id}>
                    {a.reason} · Cash correction {currency(a.cashDelta ?? 0)} · {a.changedByLabel}
                  </p>
                ))}
              <p>
                Revised historical expected cash:{' '}
                {currency(
                  details.expectedCash +
                    ledger.saleAdjustments
                      .filter((a) => a.historicalClosingId === details.id)
                      .reduce((n, a) => n + (a.cashDelta ?? 0), 0),
                )}
                <br />
                Revised variance:{' '}
                {currency(
                  (details.difference ?? 0) -
                    ledger.saleAdjustments
                      .filter((a) => a.historicalClosingId === details.id)
                      .reduce((n, a) => n + (a.cashDelta ?? 0), 0),
                )}
              </p>
              <small>The original handover and counted cash remain unchanged.</small>
            </section>
          )}
          <p>
            {details.checkoutIds.length} transactions · {details.note || 'No handover note'}
          </p>
        </Modal>
      )}
    </>
  );
}
