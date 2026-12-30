import { customerInfo } from './customer-privacy.mjs';
import { currency as screenCurrency } from './screen-money';
import { lowPartnerStock } from './partner-report.mjs';
import { useTeam } from './TeamContext';
import { myWork, toConfirm } from './team.mjs';
import PeriodFilter, { usePeriod } from './PeriodFilter';
import { stockLevel } from './material-display.mjs';
import { useMemo, useState, type ReactNode } from 'react';
import DashboardBreakdowns, { ExpenseBreakdown } from './DashboardBreakdowns';
import { expenseBreakdown } from './expense-breakdown.mjs';
import { InteractiveTrend } from './InteractiveCharts';
import { dashboardSummary, validRange } from './dashboard.mjs';
import { profitReport } from './profit.mjs';
import { recentSales, stockValue } from './stock-value.mjs';
import type { CheckoutRecord, Ledger, Material } from './types';
import './dashboard.css';
import { useWords } from './Words';
const money = (value: number) => screenCurrency(value);
const change = (value: number, previous: number) =>
  previous === 0
    ? value === 0
      ? 'No change'
      : 'No previous value to compare'
    : `${value >= previous ? '+' : ''}${(((value - previous) / Math.abs(previous)) * 100).toFixed(1)}% vs previous period`;
type Access = {
  sales: boolean;
  payments: boolean;
  expenses: boolean;
  materials: boolean;
  customers: boolean;
  /** The See costs and See profit permissions. */
  costs?: boolean;
  profit?: boolean;
};
export default function DashboardPage({
  ledger,
  ready,
  online,
  pending,
  lastSynced,
  access,
  branchControl,
  branches,
  onReceipt,
  countDue = false,
  onCount,
  onPartners,
}: {
  ledger: Ledger;
  ready: boolean;
  online: boolean;
  pending: number;
  lastSynced?: string;
  access: Access;
  /** The owner's choice of branch (All branches or one), shown with the period. */
  branchControl?: ReactNode;
  /** In the owner's All branches view: each branch's records, compared side by side. */
  branches?: { id: string; name: string; ledger: Ledger }[];
  /** Open a sale's receipt (Recent sales). */
  onReceipt?: (record: CheckoutRecord) => void;
  /** The stock count reminder (Business Settings → Jobs & payments), and opening Stock → Count. */
  countDue?: boolean;
  onCount?: () => void;
  /** Partners (plans/partners.md): open the Partners page, for partner stock below its refill point. */
  onPartners?: () => void;
}) {
  const { w, stage } = useWords();
  const team = useTeam();
  const [period, setPeriod] = usePeriod('dashboard');
  // Auto: daily for short ranges, monthly for ranges over two months.
  const [trendInterval, setTrendInterval] = useState('auto');
  const [trendShown, setTrendShown] = useState<'day' | 'week' | 'month'>('day');
  const range = { from: period.from, to: period.to };
  const valid = validRange(range.from, range.to);
  const summary = useMemo(
    () =>
      valid
        ? dashboardSummary(ledger, range.from, range.to, trendInterval === 'weekly' ? 'daily' : trendInterval)
        : null,
    [ledger, range.from, range.to, valid, trendInterval],
  );
  const branchSummaries = useMemo(
    () =>
      valid && branches?.length
        ? branches.map((b) => ({ ...b, summary: dashboardSummary(b.ledger, range.from, range.to, 'auto') }))
        : [],
    [branches, range.from, range.to, valid],
  );
  const profit = useMemo(
    () =>
      ready && valid && access.profit && access.sales
        ? (profitReport(ledger, range.from, range.to) as {
            totals: { profit: number; margin: number | null; unknownJobs: number };
          })
        : null,
    [ledger, range.from, range.to, valid, ready, access.profit, access.sales],
  );
  const stock = useMemo(
    () => (ready && access.materials && access.costs ? stockValue(ledger) : null),
    [ledger, ready, access.materials, access.costs],
  );
  const expenses = useMemo(
    () =>
      valid && ready && access.expenses
        ? {
            category: expenseBreakdown(ledger, range.from, range.to, 'category'),
            payee: expenseBreakdown(ledger, range.from, range.to, 'payee'),
          }
        : null,
    [ledger, range.from, range.to, valid, ready, access.expenses],
  );
  const recent = useMemo(
    () => (ready && access.sales ? recentSales(ledger, 10) : []),
    [ledger, ready, access.sales],
  );
  if (!ready)
    return (
      <section className="panel empty" role="status">
        Loading dashboard records…
      </section>
    );
  const card = (label: string, value: number, note: string, comparison?: string, extra?: string) => (
    <article key={label}>
      <span>{w(label)}</span>
      <strong>{money(value)}</strong>
      <small>{w(note)}</small>
      {comparison && <small>{comparison}</small>}
      {extra && <small className="dashboard-profit">{extra}</small>}
    </article>
  );
  return (
    <div className="dashboard">
      <section className="panel dashboard-filters">
        {branchControl}
        <PeriodFilter value={period} onChange={setPeriod} />
        <small>Dates use Africa/Lagos.</small>
      </section>
      {countDue && (
        <div className="dashboard-warning" role="status">
          A stock count is due.{' '}
          {onCount && (
            <button type="button" className="text-button" onClick={onCount}>
              Count stock
            </button>
          )}
        </div>
      )}
      {onPartners && lowPartnerStock(ledger).length > 0 && (
        <div className="dashboard-warning" role="status" data-partner-low>
          Partner stock below its refill point: {lowPartnerStock(ledger).length}{' '}
          {lowPartnerStock(ledger).length === 1 ? 'item' : 'items'}.{' '}
          <button type="button" className="text-button" onClick={onPartners}>
            Open Partners
          </button>
        </div>
      )}
      {!online || pending > 0 ? (
        <div className="dashboard-warning" role="status">
          {!online ? 'Offline — showing saved device records. ' : ''}
          {pending > 0
            ? `${pending} pending changes are included; totals may change after synchronization. `
            : ''}
          Other devices’ unsynced work is not included.
        </div>
      ) : (
        <p className="dashboard-freshness">
          Showing the records available on this device.
          {lastSynced &&
            ` Last synced: ${new Date(lastSynced).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' })}.`}
        </p>
      )}
      {!valid || !summary ? (
        <div className="dashboard-warning" role="alert">
          Choose valid From and To dates, in order, spanning no more than ten years.
        </div>
      ) : (
        <>
          <h2>Selected period</h2>
          <p>
            {w(
              'Sales use job creation dates and current corrected values. Collections use payment dates, not job dates.',
            )}
          </p>
          <section className="stats dashboard-stats" aria-label="Period summary">
            {access.sales &&
              card(
                'Sales value',
                summary.sales,
                w(`${summary.jobs} jobs · ${summary.cancelled} cancelled`) +
                  (summary.discounts > 0 ? ` · after ${money(summary.discounts)} discounts` : ''),
                change(summary.sales, summary.previous.sales),
                profit
                  ? `Estimated profit ${money(profit.totals.profit)}` +
                      (profit.totals.margin === null ? '' : ` (${profit.totals.margin}%)`) +
                      (profit.totals.unknownJobs
                        ? ` · ${profit.totals.unknownJobs} jobs with no cost set`
                        : '')
                  : undefined,
              )}
            {access.payments &&
              card(
                'Net collected',
                summary.netCollected,
                `${money(summary.collected)} received − ${money(summary.refunded)} refunded`,
                change(summary.netCollected, summary.previous.netCollected),
              )}
            {access.expenses &&
              card(
                'Expenses incurred',
                summary.expenseIncurred,
                'Expenses dated in this period; voided records excluded',
              )}
            {access.sales &&
              access.expenses &&
              card(
                'Income − expenses',
                summary.netIncome,
                'Sales value minus expenses incurred; includes unpaid sales and expenses.',
              )}
            {access.expenses &&
              card(
                'Expenses paid',
                summary.expensePaid,
                'Recorded payments, including older or voided expenses',
              )}
            {access.payments &&
              access.expenses &&
              card(
                'Money In − Money Out',
                summary.netCashFlow,
                'Payments received minus expenses paid. Not your bank balance.',
              )}
          </section>
          {branchSummaries.length > 1 && (
            <section className="panel dashboard-panel" aria-labelledby="branch-comparison-title">
              <h2 id="branch-comparison-title">Branches side by side</h2>
              <div className="table-wrap">
                <table aria-label="Branches side by side">
                  <thead>
                    <tr>
                      <th>Branch</th>
                      {access.sales && <th className="numeric">Sales value</th>}
                      {access.sales && <th className="numeric">Jobs</th>}
                      {access.payments && <th className="numeric">Net collected</th>}
                      {access.expenses && <th className="numeric">Expenses</th>}
                      {access.sales && <th className="numeric">Customers owe</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {branchSummaries.map((b) => (
                      <tr key={b.id}>
                        <td>{b.name}</td>
                        {access.sales && <td className="numeric">{money(b.summary.sales)}</td>}
                        {access.sales && <td className="numeric">{b.summary.jobs}</td>}
                        {access.payments && <td className="numeric">{money(b.summary.netCollected)}</td>}
                        {access.expenses && <td className="numeric">{money(b.summary.expenseIncurred)}</td>}
                        {access.sales && <td className="numeric">{money(b.summary.outstanding)}</td>}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th>All branches</th>
                      {access.sales && <th className="numeric">{money(summary.sales)}</th>}
                      {access.sales && <th className="numeric">{summary.jobs}</th>}
                      {access.payments && <th className="numeric">{money(summary.netCollected)}</th>}
                      {access.expenses && <th className="numeric">{money(summary.expenseIncurred)}</th>}
                      {access.sales && <th className="numeric">{money(summary.outstanding)}</th>}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          )}
          {(access.sales || access.payments || access.expenses) && (
            <section className="panel dashboard-panel">
              <div className="toolbar">
                <h2>
                  {trendShown === 'month' ? 'Monthly' : trendShown === 'week' ? 'Weekly' : 'Daily'} trend
                </h2>
                <label>
                  Group trend by
                  <select
                    aria-label="Trend interval"
                    value={trendInterval}
                    onChange={(e) => setTrendInterval(e.target.value)}
                  >
                    <option value="auto">Auto ({trendShown})</option>
                    <option value="daily">Day</option>
                    <option value="weekly">Week</option>
                    <option value="monthly">Month</option>
                  </select>
                </label>
              </div>
              <InteractiveTrend
                rows={summary.trend}
                sales={access.sales}
                payments={access.payments}
                expenses={access.expenses}
                formatValue={money}
                grouping={
                  trendInterval === 'daily'
                    ? 'day'
                    : trendInterval === 'weekly'
                      ? 'week'
                      : trendInterval === 'monthly'
                        ? 'month'
                        : 'auto'
                }
                onGrouping={setTrendShown}
              />
              <p className="muted">
                Collections include customer wallet deposits and subtract customer refunds. Incurred expenses
                use their expense date; paid expenses use their payment date. Account transfers and
                reconciliations are excluded.
              </p>
              <small>
                Comparison period: {summary.previous.from} to {summary.previous.to}. Corrections revise the
                original sale/payment figures.
              </small>
            </section>
          )}
          <h2>Current position</h2>
          <p>These balances and stock figures cover all dates, not only the selected period.</p>
          <section className="stats dashboard-stats" aria-label="Current balances">
            {team && (
              <article key="my-work">
                <span>My work</span>
                <strong>{myWork(team.ledger, team.actor.id).length}</strong>
                <small>{w('Jobs assigned to you now (Jobs → Filter → Assigned to me)')}</small>
                {toConfirm(team.ledger).length > 0 && team.actor.level >= team.settings.confirmRank && (
                  <small>
                    {toConfirm(team.ledger).length} work records to confirm (Users → Work to confirm)
                  </small>
                )}
              </article>
            )}
            {access.sales &&
              access.payments &&
              card(
                'Outstanding from customers',
                summary.outstanding,
                w(`${summary.outstandingJobs} jobs awaiting payment`),
              )}
            {access.expenses &&
              card('Unpaid expenses', summary.expenseOutstanding, 'Current remaining expense balances')}
            {stock &&
              card(
                'Stock value at cost',
                stock.atCost,
                stock.uncosted
                  ? `${stock.costed} materials with a cost · ${stock.uncosted} without (not counted): ${stock.uncostedNames.slice(0, 3).join(', ')}${stock.uncosted > 3 ? '…' : ''}`
                  : `All ${stock.costed} materials in stock, at their cost`,
              )}
            {stock &&
              stock.shelfItems > 0 &&
              card(
                'Shelf stock at selling price',
                stock.shelfAtPrice,
                `${stock.shelfItems} shelf item${stock.shelfItems === 1 ? '' : 's'}, at each one's lowest price (biggest pack or quantity range)`,
                undefined,
                !access.profit
                  ? `At cost ${money(stock.shelfAtCost)}`
                  : stock.shelfUncosted
                    ? `${stock.shelfUncosted} without a cost, so the possible profit isn't shown`
                    : `Possible profit ${money(stock.shelfAtPrice - stock.shelfAtCost)} (cost ${money(stock.shelfAtCost)})`,
              )}
          </section>
          <div className="dashboard-grid">
            {access.sales && (
              <section className="panel dashboard-panel dashboard-wide" aria-labelledby="recent-sales-title">
                <h2 id="recent-sales-title">{w('Recent sales')}</h2>
                <small>{w('The latest 10 sales, of any date')}</small>
                {recent.length ? (
                  recent.map((r) => (
                    <div className="dashboard-row recent-sale" key={r.record.id}>
                      <span>
                        {onReceipt ? (
                          <button type="button" className="text-button" onClick={() => onReceipt(r.record)}>
                            {customerInfo(r.customer)}
                          </button>
                        ) : (
                          customerInfo(r.customer)
                        )}
                        <small>
                          {r.items.slice(0, 2).join(', ')}
                          {r.items.length > 2 ? ` +${r.items.length - 2} more` : ''} ·{' '}
                          {new Date(r.at).toLocaleString('en-NG', {
                            timeZone: 'Africa/Lagos',
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}{' '}
                          · {r.by}
                          {access.payments ? ` · paid ${money(r.paid)} (${r.method})` : ''}
                        </small>
                      </span>
                      <strong>{money(r.total)}</strong>
                    </div>
                  ))
                ) : (
                  <p>{w('No sales yet.')}</p>
                )}
              </section>
            )}
            <DashboardBreakdowns
              services={summary.services}
              sources={summary.sources}
              customers={summary.customers}
              methods={summary.methods}
              missingQuantity={summary.missingQuantity}
              access={access}
            />
            {expenses && (
              <>
                <ExpenseBreakdown
                  title="Expenses by category"
                  rows={expenses.category}
                  total={expenses.category.reduce((s, r) => s + r.amount, 0)}
                />
                <ExpenseBreakdown
                  title="Expenses by payee"
                  rows={expenses.payee}
                  total={expenses.payee.reduce((s, r) => s + r.amount, 0)}
                />
              </>
            )}
            {access.sales && (
              <section className="panel dashboard-panel">
                <h2>{w('Job stages')}</h2>
                <small>{w('All current jobs')}</small>
                {summary.stages.length ? (
                  summary.stages.map((s) => (
                    <div className="dashboard-row" key={s.name}>
                      <span>{stage(s.name)}</span>
                      <strong>{s.count}</strong>
                    </div>
                  ))
                ) : (
                  <p>{w('No jobs yet.')}</p>
                )}
              </section>
            )}
            {access.materials && (
              <section className="panel dashboard-panel">
                <h2>Critical stock</h2>
                <small>At/below minimum, or near minimum (up to 20% above).</small>
                {summary.stockAlerts.length ? (
                  <div className="dashboard-warning" role="status">
                    {summary.stockAlerts.map((m: Material) => (
                      <div
                        className={`dashboard-row ${stockLevel(m) === 'Critical' ? 'stock-critical' : 'stock-near'}`}
                        key={m.id}
                      >
                        <span>
                          {m.name}
                          <small>
                            {stockLevel(m)} · Minimum: {m.minimumHere ?? m.minimumStock ?? 0}{' '}
                            {m.measurementUnit} · ID {m.id.slice(0, 8).toUpperCase()}
                          </small>
                        </span>
                        <strong>
                          {m.available} {m.measurementUnit}
                        </strong>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p>{w('All active materials are above their stock warning levels.')}</p>
                )}
              </section>
            )}
          </div>
          {![access.sales, access.payments, access.expenses, access.materials].some(Boolean) && (
            <section className="panel empty">
              No summary sections are available under your current page permissions.
            </section>
          )}
        </>
      )}
    </div>
  );
}
