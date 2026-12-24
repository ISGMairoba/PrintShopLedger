import { customerBalanceFast, jobBalanceFast } from './balances.mjs';
// Device history window (stage 1: checking only). A device may later keep only recent records:
// old *closed* records (collected, fully paid jobs and their payments, closed drawer days, paid
// expenses, old stock history…) are dropped and replaced by one carried-forward record per
// customer holding the customer's wallet from those records, the way books are closed with an
// opening balance. Everything the app works out from history then gives the same figures.
//
// Stage 1 changes nothing that anyone sees: `historyCheck` builds the trimmed copy in memory and
// compares the important figures both ways, so we can see on real data that they always agree.
import { businessDay } from './dashboard.mjs';
import { dashboardSummary } from './dashboard.mjs';
import { accountToken, walletBalance } from './checkout.mjs';
import { customerStatement, summaryReport, transactionRegister } from './reports.mjs';
import { drawerSnapshot } from './my-sales.mjs';
import { owingCustomers } from './reminders.mjs';
import { expenseSummary } from './expenses.mjs';
import { accountBalance, moneyTransactions } from './operations.mjs';
import { accountSummary } from './account-summary.mjs';
import { profitLoss } from './profit-loss.mjs';

const CLOSED = new Set(['Collected', 'Cancelled']);
const before = (value, cutoff) => !!value && businessDay(value) < cutoff;
// Keep the ID and date of old standalone movements until the final delta.
// That preserves ordering if a concurrent edit moves one into the window,
// and lets trimHistory count discarded movements exactly as before.
export function compactHistoryPage(rows, cutoff) {
  if (!cutoff) return rows;
  return rows.map((row) => {
    const { id, changedAt, action, jobId, expenseId } = row;
    if (jobId || expenseId || action === 'material.stock_set' || !before(changedAt, cutoff)) return row;
    return { id, changedAt };
  });
}

/** The day before a YYYY-MM-DD date. */
const dayBefore = (day) => new Date(Date.parse(day + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);

/**
 * The ledger as a device keeping records from `cutoff` (YYYY-MM-DD) would hold it: closed records
 * before the cutoff are replaced by carried-forward wallet records. Returns { ledger, dropped }.
 * @param {import('./types').Ledger} ledger
 * @param {string} cutoff
 */
export function trimHistory(ledger, cutoff) {
  // What the dropped payments, expense payments and refunds did to each money account, carried
  // forward by account and month (money in and money out apart), so balances and this month's
  // figures stay the same.
  const flows = (l, unassigned) => {
    const sums = new Map();
    const opened = new Map((ledger.moneyAccounts ?? []).map((a) => [a.id, a.openingDate]));
    for (const t of moneyTransactions(l)) {
      if (!t.accountId && !t.personal) unassigned?.add(t.id);
      if (!t.accountId || !opened.has(t.accountId) || t.paidOn < opened.get(t.accountId)) continue;
      const key = `${t.accountId}|${t.paidOn.slice(0, 7)}`;
      const sum = sums.get(key) ?? { received: 0, paid: 0 };
      if (t.direction > 0) sum.received += t.amount;
      else sum.paid += t.amount;
      sums.set(key, sum);
    }
    return sums;
  };
  // Collect unassigned transactions and totals together before building the
  // retention sets, so the full transaction list can be released first.
  const unassigned = new Set();
  const originalFlows = flows(ledger, unassigned);
  const closings = [...(ledger.drawerClosings ?? [])].sort(
    (a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt) || b.id.localeCompare(a.id),
  );
  const closedCheckouts = new Set(closings.flatMap((d) => d.checkoutIds ?? []));
  const closedRefunds = new Set(closings.flatMap((d) => d.refundIds ?? []));
  // Start from everything that could go, then keep whatever is still needed, until nothing changes.
  const jobs = new Set(
    ledger.jobs
      .filter(
        (j) =>
          before(j.createdAt, cutoff) &&
          !(j.modifiedAt && !before(j.modifiedAt, cutoff)) &&
          CLOSED.has(j.productionStatus ?? 'Added') &&
          jobBalanceFast(ledger, j).outstanding === 0,
      )
      .map((j) => j.id),
  );
  // Money not yet put in an account (Accounts → Unassigned) is still to do, so it stays.
  const payments = new Set(
    ledger.payments
      .filter(
        (p) =>
          before(p.paidOn || p.createdAt, cutoff) &&
          before(p.createdAt, cutoff) &&
          !unassigned.has('payment:' + p.id),
      )
      .map((p) => p.id),
  );
  const checkouts = new Set(
    (ledger.checkouts ?? [])
      .filter((c) => before(c.createdAt, cutoff) && (c.drawerClosingId || closedCheckouts.has(c.id)))
      .map((c) => c.id),
  );
  const adjustments = new Set(
    (ledger.saleAdjustments ?? [])
      .filter(
        (a) =>
          before(a.changedAt, cutoff) &&
          !unassigned.has('refund:' + a.id) &&
          (!['sale.refunded', 'payment.corrected'].includes(a.action) ||
            a.drawerClosingId ||
            closedRefunds.has(a.id)),
      )
      .map((a) => a.id),
  );
  const checkoutOf = new Set((ledger.checkouts ?? []).map((c) => c.id));
  // Both directions of each payment and adjustment link are handled in
  // their own passes. Iterate to closure instead of indexing them per job.
  for (let changed = true; changed; ) {
    changed = false;
    const keep = (set, id) => {
      if (id && set.delete(id)) changed = true;
    };
    for (const p of ledger.payments) {
      if (!payments.has(p.id)) {
        // A payment that stays keeps its jobs (their balance) and its checkout.
        for (const a of p.allocations) keep(jobs, a.jobId);
        keep(checkouts, p.checkoutId);
        // Some legacy payments use their own id as the checkout id. Follow
        // both links here instead of scanning all payments per checkout.
        keep(checkouts, p.id);
        continue;
      }
      if (p.allocations.some((a) => !jobs.has(a.jobId)) || (p.checkoutId && !checkouts.has(p.checkoutId)))
        keep(payments, p.id);
    }
    for (const j of ledger.jobs) {
      if (!jobs.has(j.id)) keep(checkouts, j.checkoutId);
      else if (j.checkoutId && checkoutOf.has(j.checkoutId) && !checkouts.has(j.checkoutId)) keep(jobs, j.id);
    }
    for (const c of ledger.checkouts ?? []) {
      if (checkouts.has(c.id)) {
        if ((c.jobs ?? []).some((j) => !jobs.has(j.id))) keep(checkouts, c.id);
      } else for (const j of c.jobs ?? []) keep(jobs, j.id);
    }
    for (const a of ledger.saleAdjustments ?? []) {
      if (!adjustments.has(a.id)) {
        for (const id of [a.jobId, ...(a.affectedJobIds ?? [])]) keep(jobs, id);
        for (const change of a.paymentChanges ?? []) keep(payments, change.after?.id ?? change.before?.id);
      } else if ([a.jobId, ...(a.affectedJobIds ?? [])].some((id) => id && !jobs.has(id)))
        keep(adjustments, a.id);
    }
  }

  // Drawer closings: kept when they cover anything kept, and each person's latest closings.
  const keptClosings = new Set();
  for (const d of closings) {
    if (!before(d.closedAt, cutoff)) keptClosings.add(d.id);
    if ((d.checkoutIds ?? []).some((id) => !checkouts.has(id))) keptClosings.add(d.id);
    if ((d.refundIds ?? []).some((id) => !adjustments.has(id))) keptClosings.add(d.id);
  }
  for (const user of new Set(closings.flatMap((d) => [d.fromUserId, d.toUserId]))) {
    const from = closings.find((d) => d.fromUserId === user);
    const to = closings.find((d) => d.toUserId === user);
    if (from) keptClosings.add(from.id);
    if (to) keptClosings.add(to.id);
  }
  // Expenses are always kept: they are few, and every expense total (Dashboard, Reports, Profit)
  // for a period that starts before the cutoff (e.g. "This month") needs them. (Until 12 Nov, paid
  // ones were left out, so those totals came out lower on a device keeping 7 days.)
  const expenses = new Set();

  // Stock history: old entries go, except each material's latest stock count and anything about a
  // job or expense that is kept.
  const lastCount = new Map();
  for (const h of ledger.materialHistory ?? [])
    if (h.action === 'material.stock_set') {
      const seen = lastCount.get(h.materialId);
      if (
        !seen ||
        Date.parse(h.changedAt) > Date.parse(seen.changedAt) ||
        (h.changedAt === seen.changedAt && h.id > seen.id)
      )
        lastCount.set(h.materialId, h);
    }
  const keptCounts = new Set([...lastCount.values()].map((h) => h.id));
  const dropHistory = (h) =>
    before(h.changedAt, cutoff) &&
    !keptCounts.has(h.id) &&
    (!h.jobId || jobs.has(h.jobId)) &&
    (!h.expenseId || expenses.has(h.expenseId));

  // Each customer's latest reminder stays ("last reminded" on Reminders).
  const lastReminder = new Map();
  for (const r of ledger.reminders ?? []) {
    const seen = lastReminder.get(r.customerId);
    if (!seen || r.remindedAt > seen.remindedAt) lastReminder.set(r.customerId, r);
  }
  const keptReminders = new Set([...lastReminder.values()].map((r) => r.id));

  // The wallet from dropped payments, carried forward as one record per customer.
  const carried = new Map();
  for (const p of ledger.payments)
    if (payments.has(p.id)) {
      const net = (p.walletAdded ?? 0) - (p.walletUsed ?? 0);
      carried.set(p.customerId, (carried.get(p.customerId) ?? 0) + net);
    }
  const day = dayBefore(cutoff);
  const carryForward = [...carried]
    .filter(([, net]) => net !== 0)
    .map(([customerId, net]) => ({
      id: `carry-forward:${customerId}`,
      customerId,
      amount: 0,
      method: 'Cash',
      methodLabel: 'Carried forward',
      paidOn: day,
      reference: `Wallet carried forward to ${cutoff}`,
      allocations: [],
      createdAt: `${day}T23:00:00.000Z`,
      walletAdded: net > 0 ? net : 0,
      walletUsed: net < 0 ? -net : 0,
      carryForward: true,
    }));

  // Counts that cover all history (jobs by stage on the Dashboard, jobs per customer) keep the
  // dropped jobs as numbers.
  // Totals per day of the dropped records keep earlier periods' comparisons (Dashboard).
  const stages = {},
    customerJobs = {},
    daily = {};
  const add = (day, key, amount) => {
    daily[day] ??= { sales: 0, collected: 0, refunded: 0 };
    daily[day][key] += amount;
  };
  for (const j of ledger.jobs)
    if (jobs.has(j.id)) {
      const key = j.productionStatus || 'Queued';
      stages[key] = (stages[key] ?? 0) + 1;
      customerJobs[j.customerId] = (customerJobs[j.customerId] ?? 0) + 1;
      add(businessDay(j.createdAt), 'sales', j.amount);
    }
  for (const p of ledger.payments)
    if (payments.has(p.id) && !p.refundId) add(businessDay(p.paidOn), 'collected', p.amount);
  for (const a of ledger.saleAdjustments ?? [])
    if (adjustments.has(a.id) && a.action === 'sale.refunded')
      add(businessDay(a.paidOn || a.changedAt), 'refunded', a.refundAmount);
  const next = {
    ...ledger,
    historySummary: { cutoff, stages, customerJobs, daily },
    jobs: ledger.jobs.filter((j) => !jobs.has(j.id)),
    payments: [...carryForward, ...ledger.payments.filter((p) => !payments.has(p.id))],
    checkouts: (ledger.checkouts ?? []).filter((c) => !checkouts.has(c.id)),
    saleAdjustments: (ledger.saleAdjustments ?? []).filter((a) => !adjustments.has(a.id)),
    drawerClosings: (ledger.drawerClosings ?? []).filter((d) => keptClosings.has(d.id)),
    expenses: (ledger.expenses ?? []).filter((e) => !expenses.has(e.id)),
    expenseHistory: (ledger.expenseHistory ?? []).filter((h) => !expenses.has(h.expenseId)),
    materialHistory: (ledger.materialHistory ?? []).filter((h) => !dropHistory(h)),
    materialWaste: (ledger.materialWaste ?? []).filter(
      (w) => !(before(w.changedAt, cutoff) && (!w.jobId || jobs.has(w.jobId))),
    ),
    quotations: (ledger.quotations ?? []).filter(
      (q) => !(before(q.modifiedAt || q.createdAt, cutoff) && q.validUntil < cutoff),
    ),
    reminders: (ledger.reminders ?? []).filter(
      (r) => keptReminders.has(r.id) || !before(r.remindedAt, cutoff),
    ),
  };
  const kept = flows(next);
  const carriedAccounts = [];
  for (const [key, all] of originalFlows) {
    const left = kept.get(key) ?? { received: 0, paid: 0 };
    const received = all.received - left.received,
      paid = all.paid - left.paid;
    if (!received && !paid) continue;
    const [accountId, month] = key.split('|');
    const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
      .toISOString()
      .slice(0, 10);
    carriedAccounts.push({
      id: `carry-forward:${accountId}:${month}`,
      action: 'carried',
      accountId,
      amount: received - paid,
      received,
      paid,
      paidOn: monthEnd < day ? monthEnd : day,
      reason: `Older records carried forward (${month})`,
      modifiedByLabel: 'This device',
      carryForward: true,
    });
  }
  next.accountEntries = [...(ledger.accountEntries ?? []), ...carriedAccounts];
  const count = (key) => (ledger[key] ?? []).length - (next[key] ?? []).length;
  return {
    ledger: next,
    dropped: {
      jobs: jobs.size,
      payments: payments.size,
      checkouts: count('checkouts'),
      saleAdjustments: count('saleAdjustments'),
      drawerClosings: count('drawerClosings'),
      expenses: expenses.size,
      materialHistory: count('materialHistory'),
      materialWaste: count('materialWaste'),
      quotations: count('quotations'),
      reminders: count('reminders'),
    },
    carried: carryForward.length,
  };
}

/** YYYY-MM-DD, `days` days before `day`. */
export const daysBefore = (day, days) =>
  new Date(Date.parse(day + 'T12:00:00Z') - days * 86400000).toISOString().slice(0, 10);
/** The windows the check tries: short ones while the business is young, up to 3 months. */
export const CHECK_WINDOWS = [
  { label: '7 days', days: 7 },
  { label: '14 days', days: 14 },
  { label: '30 days', days: 30 },
  { label: '3 months', months: 3 },
];
/**
 * The history check for every window in CHECK_WINDOWS: [{ label, ...historyCheck }].
 * @param {import('./types').Ledger} ledger
 */
export function historyChecks(ledger, now = new Date().toISOString()) {
  const today = businessDay(now);
  return CHECK_WINDOWS.map((w) => ({
    label: w.label,
    ...historyCheck(ledger, {
      now,
      cutoff: w.days ? daysBefore(today, w.days) : monthsBefore(today, w.months),
    }),
  }));
}
/** YYYY-MM-DD, `months` months before `day`. */
export function monthsBefore(day, months) {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

/**
 * Compare the figures the app works out from history, from the full ledger and from a copy that
 * keeps records from `cutoff` only. Returns { cutoff, checked, differences: [{ what, full, trimmed }],
 * dropped }.
 * @param {import('./types').Ledger} ledger
 * @param {{ cutoff?: string, now?: string }} [options]
 */
export function historyCheck(ledger, { now = new Date().toISOString(), cutoff } = {}) {
  const today = businessDay(now);
  const from = cutoff ?? monthsBefore(today, 3);
  const { ledger: trimmed, dropped } = trimHistory(ledger, from);
  const differences = [];
  let checked = 0;
  const same = (what, figure) => {
    checked += 1;
    let full, small;
    try {
      full = JSON.stringify(figure(ledger));
    } catch (cause) {
      full = 'error: ' + (cause instanceof Error ? cause.message : String(cause));
    }
    try {
      small = JSON.stringify(figure(trimmed));
    } catch (cause) {
      small = 'error: ' + (cause instanceof Error ? cause.message : String(cause));
    }
    if (full !== small && differences.length < 50) {
      // Show where they part, so a difference is easy to read.
      let at = 0;
      while (at < full.length && full[at] === small[at]) at++;
      const start = Math.max(0, at - 60);
      differences.push({ what, full: full.slice(start, at + 160), trimmed: small.slice(start, at + 160) });
    }
  };
  for (const c of ledger.customers) {
    same(`Wallet of ${c.name}`, (l) => walletBalance(l, c.id));
    same(`Amount owed by ${c.name}`, (l) => customerBalanceFast(l, c.id));
    same(`Checkout account check for ${c.name}`, (l) => accountToken(l, c.id));
    same(`Statement of ${c.name} since ${from}`, (l) => {
      const s = customerStatement(l, c.id, from, today, { now });
      return { ...s, customer: undefined };
    });
  }
  same('Customers who owe', (l) => owingCustomers(l, now));
  const periods = [
    [from, today],
    [monthsBefore(today, 1) > from ? monthsBefore(today, 1) : from, today],
    [today, today],
  ];
  // Expense totals for This month, which often starts before the cutoff: all expenses are kept, so
  // they must match whatever the period.
  const monthStart = today.slice(0, 8) + '01';
  same(`Expenses ${monthStart} to ${today}`, (l) => expenseSummary(l, monthStart, today));
  same(`Dashboard expenses ${monthStart} to ${today}`, (l) => {
    const d = dashboardSummary(l, monthStart, today);
    return [d.expenseIncurred, d.expensePaid, d.expenseOutstanding];
  });
  for (const [a, b] of periods) {
    same(`Dashboard ${a} to ${b}`, (l) => dashboardSummary(l, a, b));
    same(`Summary report ${a} to ${b}`, (l) => summaryReport(l, a, b, undefined, { today }));
    same(`Transactions ${a} to ${b}`, (l) => transactionRegister(l, a, b));
    same(`Expenses ${a} to ${b}`, (l) => expenseSummary(l, a, b));
  }
  const users = new Set([
    ...(ledger.checkouts ?? []).map((c) => c.createdBy),
    ...(ledger.drawerClosings ?? []).flatMap((d) => [d.fromUserId, d.toUserId]),
  ]);
  for (const user of users) same(`Cash drawer of ${user}`, (l) => drawerSnapshot(l, user));
  for (const a of ledger.moneyAccounts ?? []) {
    same(`Balance of ${a.name}`, (l) => {
      const { balance, received, paid } = accountBalance(l, a.id, today);
      return { balance, received, paid };
    });
  }
  same('Accounts summary', (l) =>
    accountSummary(
      l,
      (l.moneyAccounts ?? []).filter((a) => !a.archived),
      today,
    ),
  );
  for (const [a, b] of periods)
    same(`Profit and loss ${a} to ${b}`, (l) => {
      const { previous: _previous, ...r } = profitLoss(l, a, b);
      return r;
    });
  same('Stock levels', (l) => l.materials.map((m) => [m.id, m.available]));
  same('Latest stock counts', (l) =>
    l.materials.map((m) => {
      const counts = (l.materialHistory ?? []).filter(
        (h) => h.materialId === m.id && h.action === 'material.stock_set',
      );
      counts.sort((x, y) => Date.parse(y.changedAt) - Date.parse(x.changedAt) || y.id.localeCompare(x.id));
      return [m.id, counts[0]?.id ?? null];
    }),
  );
  return { cutoff: from, checkedAt: now, checked, differences, dropped };
}
