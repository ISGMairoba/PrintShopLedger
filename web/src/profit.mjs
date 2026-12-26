// Reports → Profit: what each job sold for and its estimated cost, from the costs the business set:
// * a pricing-template job: the template's estimated expenses at the sale (its snapshot);
// * a service with a cost (Pricing Templates → Costs): that cost per unit × the amount used;
// * otherwise the cost linked to its material (fixed, or the materials confirmed in production);
// * plus materials added in production, unless their cost is already in the price.
// Jobs with no cost to go on are counted separately, so the profit is never guessed.
import { moneyMoveTotals } from './money-moves.mjs';
import { materialKobo, ownBasis } from './item-cost.mjs';
import { snapshotUnknownCosts } from './pricing-templates.mjs';
import { actualJobCost } from './actual-cost.mjs';
import { businessDay } from './dashboard.mjs';
import { extraMaterialsCost, extraUsages } from './production-materials.mjs';

/**
 * Kobo per unit of a material: its own cost price (Materials), else an active whole cost linked to
 * it; null when none is set (item-cost.mjs).
 */
export const materialUnitCost = (ledger, materialId) => materialKobo(ledger, materialId);

/** Whether a job's item cost is an own part on top of its material (as stamped at the sale, else today's). */
const isOwnPart = (rates, service) =>
  rates?.service != null ? rates.serviceBasis === 'own' : ownBasis(service?.costing);
/**
 * The item's own part of a job's cost (kobo), for an own-part cost (item-cost.mjs); 0 otherwise.
 * The actual cost method adds it to the stock the job really took.
 */
export function ownPartKobo(ledger, job) {
  if (job.templateSnapshot) return 0;
  const service = ledger.services.find((s) => s.id === job.serviceId);
  const rates = job.costRates;
  if (!isOwnPart(rates, service)) return 0;
  const rate =
    rates?.service != null
      ? rates.service
      : service?.costing?.amount != null
        ? service.costing.amount / (service.costing.per || 1)
        : null;
  if (rate == null) return 0;
  const used = job.materialNeeded > 0 ? job.materialNeeded : (job.quantity ?? 1);
  return Math.round(used * rate);
}

const linkedCache = new WeakMap();
/**
 * Expenses linked to orders (Expenses → For orders), shared among their orders by order amount
 * (equally when none has an amount). Voided expenses and cancelled orders are left out.
 * @returns {Map<string, number>} job id → kobo
 */
export function linkedExpenseShares(ledger) {
  const key = ledger.expenses ?? [];
  // A filtered report (by price list, by whose items…) keeps every order in allJobs: a shared expense
  // is split across all the orders it is linked to, then the report shows only its orders' parts
  // (audit 26 Dec 2026, R1).
  const all = ledger.allJobs ?? ledger.jobs;
  const cached = linkedCache.get(key);
  if (cached && cached.jobs === all) return cached.shares;
  const shares = new Map();
  const jobs = new Map((all ?? []).map((j) => [j.id, j]));
  for (const e of key) {
    if (e.voided || !e.jobIds?.length) continue;
    const linked = e.jobIds.map((id) => jobs.get(id)).filter((j) => j && j.productionStatus !== 'Cancelled');
    if (!linked.length) continue;
    const total = linked.reduce((n, j) => n + Math.max(0, j.amount), 0);
    for (const j of linked)
      shares.set(
        j.id,
        (shares.get(j.id) ?? 0) +
          (total > 0 ? (e.amount * Math.max(0, j.amount)) / total : e.amount / linked.length),
      );
  }
  linkedCache.set(key, { jobs: all, shares });
  return shares;
}

/**
 * The estimated cost of one job (kobo), including its share of expenses linked to it, and whether every part of it had a cost to go on.
 * @returns {{ kobo: number, known: boolean, basis: string }}
 */
export function jobCost(ledger, job) {
  const linked = linkedExpenseShares(ledger).get(job.id) ?? 0;
  const own = ownJobCost(ledger, job);
  return linked
    ? { ...own, kobo: Math.round(own.kobo + linked), basis: `${own.basis} + linked expenses` }
    : own;
}

/** @returns {{ kobo: number, known: boolean, basis: string }} */
function ownJobCost(ledger, job) {
  // Costs as they were when the job was sold (stamped by the business). Where none was set yet,
  // or for older jobs, today's cost is used, so costs added later still count.
  const rates = job.costRates;
  const unitCost = (materialId) => rates?.materials?.[materialId] ?? materialUnitCost(ledger, materialId);
  let kobo = 0,
    known = true,
    basis;
  if (job.templateSnapshot) {
    kobo = Math.round(Number(job.templateSnapshot.price?.cost ?? NaN) * 100);
    if (!Number.isFinite(kobo)) (kobo = 0), (known = false);
    // A cost it was priced without (an item with no cost) leaves its profit incomplete.
    if (snapshotUnknownCosts(job.templateSnapshot, job.quantity).length) known = false;
    basis = 'Template estimate';
  } else {
    const service = ledger.services.find((s) => s.id === job.serviceId);
    const used = job.materialNeeded > 0 ? job.materialNeeded : (job.quantity ?? 1);
    const serviceRate =
      rates?.service != null
        ? rates.service
        : service?.costing?.amount != null
          ? service.costing.amount / (service.costing.per || 1)
          : null;
    // An own-part cost (item-cost.mjs) is added to its material's cost; a whole cost replaces it.
    const ownPart = serviceRate != null && isOwnPart(rates, service);
    if (serviceRate != null && !ownPart) {
      kobo = used * serviceRate;
      basis = 'Service cost';
    } else if (ownPart && !job.materialId && !job.materialChoice) {
      kobo = used * serviceRate;
      basis = 'Item cost';
    } else if (job.materialId) {
      const rate = unitCost(job.materialId);
      if (rate === null) known = false;
      else kobo = used * rate;
      basis = 'Material cost';
    } else if (job.materialChoice) {
      const usages = job.materialUsed?.usages?.length
        ? job.materialUsed.usages
        : [
            {
              materialId: job.materialChoice.plannedMaterialId ?? job.materialChoice.options[0],
              quantity: job.materialChoice.work,
            },
          ];
      for (const u of usages) {
        const rate = unitCost(u.materialId);
        if (rate === null) known = false;
        else kobo += u.quantity * rate;
      }
      basis = job.materialUsed ? 'Materials confirmed' : 'Materials planned';
    } else {
      known = false;
      basis = 'No cost set';
    }
    if (ownPart && (job.materialId || job.materialChoice)) {
      kobo += used * serviceRate;
      basis = `${basis} + item cost`;
    }
  }
  if (extraUsages(job).length && !job.extraMaterials?.costCovered) {
    const extra = extraMaterialsCost(ledger, extraUsages(job));
    kobo += extra.kobo;
    if (extra.unpriced.length) known = false;
  }
  return { kobo: Math.round(kobo), known, basis };
}

/** Profit for jobs sold from `from` to `to` (Lagos days); cancelled jobs are left out. */
export function profitReport(ledger, from, to) {
  const rows = [];
  for (const job of ledger.jobs) {
    if (job.productionStatus === 'Cancelled') continue;
    const day = businessDay(job.createdAt);
    if (day < from || day > to) continue;
    const cost = jobCost(ledger, job);
    const actual = actualJobCost(ledger, job);
    rows.push({
      id: job.id,
      day,
      item: job.templateSnapshot?.template?.name ?? job.service ?? 'Job',
      description: job.description,
      revenue: job.amount,
      cost: cost.kobo,
      known: cost.known,
      basis: cost.basis,
      profit: job.amount - cost.kobo,
      // Actual (actual-cost.mjs): stock really taken at actual cost, plus linked expenses.
      actualCost: actual.kobo,
      actualKnown: actual.known,
      actualProfit: job.amount - actual.kobo,
      actualBasis: actual.basis,
      provisional: actual.provisional,
    });
  }
  rows.sort((a, b) => a.day.localeCompare(b.day) || a.item.localeCompare(b.item));
  const sum = (list, key) => list.reduce((n, r) => n + r[key], 0);
  const knownRows = rows.filter((r) => r.known);
  const actualRows = rows.filter((r) => r.actualKnown);
  const byItem = new Map();
  for (const r of rows) {
    const g = byItem.get(r.item) ?? { item: r.item, jobs: 0, revenue: 0, cost: 0, profit: 0, unknown: 0 };
    g.jobs += 1;
    if (r.known) {
      g.revenue += r.revenue;
      g.cost += r.cost;
      g.profit += r.profit;
    } else g.unknown += 1;
    byItem.set(r.item, g);
  }
  const revenue = sum(knownRows, 'revenue'),
    profit = sum(knownRows, 'profit');
  return {
    from,
    to,
    totals: {
      jobs: rows.length,
      revenue,
      cost: sum(knownRows, 'cost'),
      profit,
      margin: revenue ? Math.round((profit / revenue) * 1000) / 10 : null,
      unknownJobs: rows.length - knownRows.length,
      unknownRevenue: sum(rows, 'revenue') - revenue,
      // The part of those jobs' cost that is known (a job can be partly costed).
      partialCost: sum(rows, 'cost') - sum(knownRows, 'cost'),
      // Actual cost and profit of the jobs whose cost is known (the estimate where a job took no stock),
      // and every known part of every job (profit & loss counts those, as it does for estimates).
      actualCost: sum(actualRows, 'actualCost'),
      actualProfit: sum(actualRows, 'revenue') - sum(actualRows, 'actualCost'),
      actualJobs: actualRows.length,
      actualCostAll: sum(rows, 'actualCost'),
      actualUnknownJobs: rows.length - actualRows.length,
      provisionalJobs: rows.filter((r) => r.provisional).length,
      // Gifts, grants and other money that is not a sale (Accounts → Money in / out).
      otherIncome: moneyMoveTotals(ledger, from, to).other_income,
    },
    byItem: [...byItem.values()].sort((a, b) => b.profit - a.profit || a.item.localeCompare(b.item)),
    jobs: rows,
  };
}

/** The profit report as sections for CSV and PDF. */
export function profitSections(report, { money, unit = ' (NGN)' }) {
  const t = report.totals;
  return [
    {
      title: 'Summary',
      columns: ['Item', 'Value'],
      widths: [3, 2],
      numeric: [1],
      rows: [
        ['Period', `${report.from} to ${report.to}`],
        ['Jobs sold', t.jobs],
        [`Sales with a known cost${unit}`, money(t.revenue)],
        [`Estimated cost${unit}`, money(t.cost)],
        [`Estimated profit${unit}`, money(t.profit)],
        [`Actual cost of jobs with a cost${unit}`, money(t.actualCost ?? 0)],
        [`Actual profit of jobs with a cost${unit}`, money(t.actualProfit ?? 0)],
        ['Jobs with materials not yet confirmed (actual is provisional)', t.provisionalJobs ?? 0],
        ['Margin', t.margin === null ? '—' : `${t.margin}%`],
        ['Jobs with no cost set', t.unknownJobs],
        [`Their sales (not in the profit)${unit}`, money(t.unknownRevenue)],
        [`Other income: gifts, grants (not in the profit)${unit}`, money(t.otherIncome ?? 0)],
      ],
    },
    {
      title: 'By service or template',
      columns: ['Service / template', 'Jobs', `Sales${unit}`, `Cost${unit}`, `Profit${unit}`, 'No cost set'],
      widths: [30, 8, 14, 14, 14, 10],
      numeric: [1, 2, 3, 4, 5],
      rows: report.byItem.map((g) => [
        g.item,
        g.jobs,
        money(g.revenue),
        money(g.cost),
        money(g.profit),
        g.unknown,
      ]),
    },
    {
      title: 'Jobs',
      columns: [
        'Date',
        'Service / template',
        'Description',
        `Sale${unit}`,
        `Cost${unit}`,
        `Profit${unit}`,
        'Cost from',
        `Actual cost${unit}`,
        `Actual profit${unit}`,
        'Actual from',
      ],
      widths: [9, 15, 20, 10, 10, 10, 11, 10, 10, 12],
      numeric: [3, 4, 5, 7, 8],
      rows: report.jobs.map((r) => [
        r.day,
        r.item,
        r.description,
        money(r.revenue),
        r.known ? money(r.cost) : '—',
        r.known ? money(r.profit) : '—',
        r.basis,
        r.actualKnown ? money(r.actualCost) : '—',
        r.actualKnown ? money(r.actualProfit) : '—',
        `${r.actualBasis}${r.provisional ? ' (provisional)' : ''}`,
      ]),
    },
  ];
}
