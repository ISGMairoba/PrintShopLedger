import { useEffect, useState, type FormEvent } from 'react';
import Icon from '../Icon';
import ResponsiveTable from '../ResponsiveTable';
import { currency } from '../receipts.mjs';
import { businesses, paymentLedger, type BusinessRow } from './console-api';
import { businessShows, findBusinesses } from './console-filters.mjs';
import { StateBadge } from './ConsoleSubscription';
import { receiptRef } from './receipt-ref.mjs';

type Show = keyof typeof businessShows;
type BillingTab = 'subscriptions' | 'payments';
const states = ['active', 'trial', 'grace', 'expired', 'suspended', 'none'] as const;
const label = (state: string) =>
  state === 'none' ? 'No subscription' : state[0].toUpperCase() + state.slice(1);
const count = (n: number) => n.toLocaleString('en-NG');
const day = (date: Date) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return [part('year'), part('month'), part('day')].join('-');
};
const range = () => {
  const now = new Date();
  return { from: day(new Date(now.getTime() - 29 * 86400000)), to: day(now) };
};
const endDate = (value?: string | null) =>
  value
    ? new Date(value).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium' })
    : 'No end date';

function useReport<T>(load: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ data?: T; error?: string; key: string }>({ key: '' });
  const [revision, setRevision] = useState(0);
  const request = JSON.stringify([key, revision]);
  useEffect(() => {
    let current = true;
    load()
      .then((data) => {
        if (current) setState({ data, key: request });
      })
      .catch((cause) => {
        if (current)
          setState({ error: cause instanceof Error ? cause.message : String(cause), key: request });
      });
    return () => {
      current = false;
    };
    // The request key includes all report filters and the refresh revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);
  return { ...(state.key === request ? state : {}), refresh: () => setRevision((n) => n + 1) };
}

function Tile({
  title,
  value,
  detail,
  onClick,
}: {
  title: string;
  value: string;
  detail?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="console-metric" onClick={onClick}>
      <span>{title}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
      <Icon name="next" />
    </button>
  );
}

export function ConsoleDashboard({
  onBusinesses,
  onBilling,
}: {
  onBusinesses: (show: Show) => void;
  onBilling: (tab: BillingTab, state?: string) => void;
}) {
  const shops = useReport(businesses, 'dashboard');
  const dates = range();
  const money = useReport(() => paymentLedger(dates.from, dates.to, '', 0, 1), JSON.stringify(dates));
  const rows = shops.data;
  const total = (predicate: (b: BusinessRow) => boolean) =>
    rows ? count(rows.filter(predicate).length) : '—';
  return (
    <>
      <div className="console-title-row">
        <h1>Dashboard</h1>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            shops.refresh();
            money.refresh();
          }}
        >
          <Icon name="sync" /> Refresh
        </button>
      </div>
      <section className="panel">
        <h2>Platform billing</h2>
        {money.error && <p role="alert">Subscription collections could not load: {money.error}</p>}
        <div className="console-metrics">
          <Tile
            title="Subscription collections"
            value={money.data ? currency(money.data.collected) : '—'}
            detail="Last 30 calendar days · excludes voids"
            onClick={() => onBilling('payments')}
          />
          <Tile
            title="Active subscriptions"
            value={total((b) => b.subscription === 'active')}
            onClick={() => onBilling('subscriptions', 'active')}
          />
          <Tile
            title="Trials"
            value={total((b) => b.subscription === 'trial')}
            onClick={() => onBilling('subscriptions', 'trial')}
          />
          <Tile
            title="No subscription"
            value={total((b) => (b.subscription ?? 'none') === 'none')}
            onClick={() => onBilling('subscriptions', 'none')}
          />
        </div>
      </section>
      <section className="panel">
        <h2>Needs attention</h2>
        {shops.error && <p role="alert">{shops.error}</p>}
        <div className="console-metrics">
          <Tile
            title="Open problems"
            value={total((b) => businessShows.problems(b))}
            detail="Businesses affected"
            onClick={() => onBusinesses('problems')}
          />
          <Tile
            title="Ending in 14 days"
            value={total(
              (b) =>
                ['active', 'trial'].includes(b.subscription ?? '') && businessShows.renewing(b, Date.now()),
            )}
            onClick={() => onBilling('subscriptions', 'renewing')}
          />
          <Tile
            title="Grace, expired or suspended"
            value={total((b) => businessShows.lapsed(b))}
            onClick={() => onBilling('subscriptions', 'lapsed')}
          />
          <Tile
            title="Quiet for 7 days"
            value={total((b) => businessShows.quiet(b, Date.now()))}
            onClick={() => onBusinesses('quiet')}
          />
        </div>
      </section>
      <section className="panel">
        <h2>Business activity</h2>
        <div className="console-metrics">
          <Tile
            title="Businesses"
            value={rows ? count(rows.length) : '—'}
            detail={rows ? total((b) => b.events7 > 0) + ' with changes in 7 days' : undefined}
            onClick={() => onBusinesses('')}
          />
          <Tile
            title="Jobs recorded"
            value={rows ? count(rows.reduce((n, b) => n + b.jobs, 0)) : '—'}
            onClick={() => onBusinesses('')}
          />
          <Tile
            title="Customers"
            value={rows ? count(rows.reduce((n, b) => n + b.customers, 0)) : '—'}
            onClick={() => onBusinesses('')}
          />
        </div>
      </section>
    </>
  );
}

export function ConsoleBilling({
  tab,
  state,
  onTab,
  onOpen,
}: {
  tab: BillingTab;
  state: string;
  onTab: (tab: BillingTab, state?: string) => void;
  onOpen: (id: string) => void;
}) {
  return (
    <>
      <div className="console-title-row">
        <h1>Billing</h1>
      </div>
      <div className="settings-tabs console-billing-tabs" role="tablist" aria-label="Billing sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'subscriptions'}
          onClick={() => onTab('subscriptions')}
          className={tab === 'subscriptions' ? '' : 'secondary'}
        >
          Subscriptions
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'payments'}
          onClick={() => onTab('payments')}
          className={tab === 'payments' ? '' : 'secondary'}
        >
          Payments
        </button>
      </div>
      {tab === 'subscriptions' ? (
        <Subscriptions state={state} onState={(s) => onTab('subscriptions', s)} onOpen={onOpen} />
      ) : (
        <Payments onOpen={onOpen} />
      )}
    </>
  );
}

function Subscriptions({
  state,
  onState,
  onOpen,
}: {
  state: string;
  onState: (state: string) => void;
  onOpen: (id: string) => void;
}) {
  const report = useReport(businesses, 'subscriptions');
  const [query, setQuery] = useState('');
  const filtered = findBusinesses(report.data ?? [], { query, sort: 'renews' }).filter((b) => {
    if (state === 'renewing')
      return ['trial', 'active'].includes(b.subscription ?? '') && businessShows.renewing(b, Date.now());
    if (state === 'lapsed') return businessShows.lapsed(b);
    return !state || (b.subscription ?? 'none') === state;
  }) as BusinessRow[];
  return (
    <section className="panel">
      <div className="toolbar console-report-toolbar">
        <h2>Subscriptions</h2>
        <input
          type="search"
          placeholder="Search businesses or plans"
          aria-label="Search subscriptions"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select aria-label="Subscription status" value={state} onChange={(e) => onState(e.target.value)}>
          <option value="">All statuses</option>
          <option value="renewing">Ending in 14 days</option>
          <option value="lapsed">Grace, expired or suspended</option>
          {states.map((s) => (
            <option key={s} value={s}>
              {label(s)}
            </option>
          ))}
        </select>
        <button type="button" className="secondary" onClick={report.refresh}>
          <Icon name="sync" /> Refresh
        </button>
      </div>
      {report.error && <p role="alert">{report.error}</p>}
      {!report.data && !report.error && <p role="status">Loading subscriptions…</p>}
      {report.data && !filtered.length && <p className="muted">No matching subscriptions.</p>}
      {!!filtered.length && (
        <ResponsiveTable
          columns={[
            { index: 0, label: 'Business', details: [1] },
            { index: 2, label: 'Status', details: [3] },
          ]}
        >
          <table aria-label="Subscriptions">
            <thead>
              <tr>
                <th>Business</th>
                <th>Plan</th>
                <th>Status</th>
                <th>End date</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((b) => (
                <tr key={b.id}>
                  <td>
                    <button type="button" className="link-button" onClick={() => onOpen(b.id)}>
                      {b.name}
                    </button>
                  </td>
                  <td>{b.plan ?? 'No plan'}</td>
                  <td>
                    <StateBadge state={b.subscription ?? 'none'} />
                  </td>
                  <td>{endDate(b.expiresAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTable>
      )}
    </section>
  );
}

function Payments({ onOpen }: { onOpen: (id: string) => void }) {
  const [draft, setDraft] = useState(() => ({ ...range(), query: '' }));
  const [filter, setFilter] = useState(draft);
  const [offset, setOffset] = useState(0);
  const report = useReport(
    () => paymentLedger(filter.from, filter.to, filter.query, offset),
    JSON.stringify([filter, offset]),
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setOffset(0);
    setFilter({ ...draft, query: draft.query.trim() });
    report.refresh();
  };
  const changed = draft.from !== filter.from || draft.to !== filter.to || draft.query.trim() !== filter.query;
  const invalid = !draft.from || !draft.to || draft.from > draft.to;
  return (
    <section className="panel">
      <h2>Subscription payments</h2>
      <p className="muted">
        These figures cover subscription payments from current businesses. Voided payments remain visible
        and are excluded from collections.
      </p>
      <form className="console-payment-filters" onSubmit={submit}>
        <label>
          From
          <input
            type="date"
            value={draft.from}
            onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
            required
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={draft.to}
            onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
            required
          />
        </label>
        <label>
          Search
          <input
            type="search"
            placeholder="Business, reference or receipt"
            value={draft.query}
            onChange={(e) => setDraft((d) => ({ ...d, query: e.target.value }))}
          />
        </label>
        <button type="submit" disabled={invalid}>
          <Icon name="filter" /> Apply
        </button>
      </form>
      {invalid && <p role="alert">Choose a valid date range.</p>}
      {changed && !invalid && <p role="status">Apply filters to update these totals.</p>}
      {report.error && <p role="alert">{report.error}</p>}
      {!report.data && !report.error && <p role="status">Loading payments…</p>}
      {report.data && (
        <>
          <div className="console-ledger-total">
            <span>
              Collections <strong>{currency(report.data.collected)}</strong>
            </span>
            <span>
              {count(report.data.validCount)} valid · {count(report.data.count - report.data.validCount)}{' '}
              voided
            </span>
          </div>
          {!report.data.rows.length ? (
            <p className="muted">No payments on this page.</p>
          ) : (
            <ResponsiveTable
              columns={[
                { index: 0, label: 'Business', details: [1, 2] },
                { index: 3, label: 'Amount', details: [4, 5] },
              ]}
            >
              <table aria-label="Subscription payments">
                <thead>
                  <tr>
                    <th>Business</th>
                    <th>Paid on</th>
                    <th>Receipt</th>
                    <th className="numeric">Amount</th>
                    <th>Method / reference</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {report.data.rows.map((p) => (
                    <tr key={p.id} className={p.voidedAt ? 'console-void' : ''}>
                      <td>
                        <button type="button" className="link-button" onClick={() => onOpen(p.shopId)}>
                          {p.business}
                        </button>
                        <small>{p.planName || 'No plan'}</small>
                      </td>
                      <td>{p.paidOn}</td>
                      <td>{p.receiptNo == null ? '—' : receiptRef(p.receiptNo)}</td>
                      <td className="numeric">{currency(p.amount)}</td>
                      <td>
                        {p.method}
                        <small>{p.reference}</small>
                      </td>
                      <td>
                        {p.voidedAt ? 'Voided' : 'Recorded'}
                        {p.voidReason && <small>{p.voidReason}</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ResponsiveTable>
          )}
          <div className="console-ledger-pagination">
            <span>
              {report.data.count ? Math.min(offset + 1, report.data.count) : 0}–
              {Math.min(offset + report.data.rows.length, report.data.count)} of {count(report.data.count)}
            </span>
            <button
              type="button"
              className="secondary"
              disabled={!offset}
              onClick={() => setOffset((n) => Math.max(0, n - 50))}
            >
              Previous
            </button>
            <button
              type="button"
              className="secondary"
              disabled={offset + 50 >= report.data.count}
              onClick={() => setOffset((n) => n + 50)}
            >
              Next
            </button>
          </div>
        </>
      )}
    </section>
  );
}
