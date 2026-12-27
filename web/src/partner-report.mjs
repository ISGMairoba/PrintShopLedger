import { itemCostParts } from './item-cost.mjs';
// Partners, step 5 (plans/partners.md): reports, the Dashboard's low-stock count, the warning when
// the cost of making an item goes above its fixed price, and collection in parts.
// * Sales: the partner's jobs for the item in the period (a job made to fill the stock is not a sale).
// * Cost: the estimated cost of those sales and of the stock made in the period (profit.mjs jobCost),
//   counted when the stock is made (decision 8, the default).
// * Stock held: on hand × the cost of making one (the jobs that made stock, else the item's cost).
// * Stock age: the oldest pieces still on hand, first made first used.
// * Written off: counts below what was expected, and stock left when an agreement ended as
//   written off, at the cost of making one.
// * Collection: a partner job is collected all together unless its agreement allows parts; parts
//   use the job's handovers (job-handover.mjs), shown as "200 of 300 collected".
import { businessDay } from './dashboard.mjs';
import { jobCost } from './profit.mjs';
import { jobParts } from './job-handover.mjs';

const DAY = 86400000;

/** Partner items not ended whose stock on hand is below their refill point. */
export const lowPartnerStock = (ledger) =>
  (ledger.partnerItems ?? []).filter((p) => p.status !== 'ended' && p.onHand < p.refillAt);

/** The customers with a partner agreement still running (Customers shows a Partner badge). */
export const partnerCustomers = (ledger) =>
  new Set(
    [...(ledger.partnerItems ?? []), ...(ledger.partnerPrices ?? []).filter((r) => !r.ended)]
      .filter((p) => p.status !== 'ended')
      .map((p) => p.customerId),
  );

/** What the jobs that made the item's stock cost per piece (kobo), else its own cost; null when unknown. */
export function partnerUnitCost(ledger, item) {
  let kobo = 0,
    pieces = 0;
  for (const job of ledger.jobs ?? []) {
    if (job.productionStatus === 'Cancelled') continue;
    const built =
      job.partnerBuild?.itemId === item.id
        ? job.partnerBuild.quantity
        : job.partner?.itemId === item.id
          ? (job.partner.made ?? 0)
          : 0;
    if (!built) continue;
    const cost = jobCost(ledger, job);
    if (!cost.known) continue;
    // A job that made stock (a build, or a sale made with extra): its cost per piece.
    const perPiece = cost.kobo / Math.max(1, job.partnerBuild ? built : (job.quantity ?? 1));
    kobo += perPiece * built;
    pieces += built;
  }
  if (pieces > 0) return Math.round(kobo / pieces);
  const service = ledger.services.find((s) => s.id === item.id);
  const total = service ? itemCostParts(ledger, service).total : null;
  return total === null ? null : Math.round(total);
}

/** When making one costs more than the fixed price: the cost and the price (kobo), else null. */
export function costAbovePrice(ledger, item) {
  const price = ledger.services.find((s) => s.id === item.id)?.price;
  const cost = partnerUnitCost(ledger, item);
  return cost !== null && typeof price === 'number' && cost > price ? { cost, price } : null;
}

/** Days since the oldest piece still on hand was made (first made, first used); null when none. */
export function stockAgeDays(item, now = new Date()) {
  /** @type {{ at: string, left: number }[]} */
  const lots = [];
  for (const m of item.moves ?? []) {
    const q = Number(m.quantity ?? 0);
    if (q > 0) lots.push({ at: m.at, left: q });
    else if (q < 0) {
      let take = -q;
      while (take > 0 && lots.length) {
        const used = Math.min(take, lots[0].left);
        lots[0].left -= used;
        take -= used;
        if (lots[0].left <= 0) lots.shift();
      }
    }
  }
  // Stock from before the history kept (or counted in) has the agreement's start as its date.
  const held = lots.reduce((n, l) => n + l.left, 0);
  const oldest = held < item.onHand ? (item.createdAt ?? lots[0]?.at) : lots[0]?.at;
  if (!item.onHand || !oldest) return null;
  return Math.max(0, Math.floor((now.getTime() - Date.parse(oldest)) / DAY));
}

/** A partner's collection rule for a job ('together' unless its agreement allows parts). */
export const partnerCollectRule = (ledger, job) => {
  const id = job.partner?.itemId;
  if (!id) return null;
  return (ledger.partnerItems ?? []).find((p) => p.id === id)?.collectRule ?? 'together';
};

/**
 * Partner jobs being collected in parts, with how many are collected ("200 of 300 collected").
 * @returns {{ job: any, total: number, done: number, collected: number, ready: number }[]}
 */
export const collectingInParts = (ledger) =>
  (ledger.jobs ?? [])
    .filter((j) => j.partner?.itemId && !['Collected', 'Cancelled'].includes(j.productionStatus ?? 'Added'))
    .map((job) => ({ job, ...jobParts(job) }))
    .filter((p) => p.collected > 0);

/**
 * @typedef {{ id: string, partner: string, item: string, status: string, price: number, sold: number,
 *   sales: number, cost: number, known: boolean, profit: number, made: number, onHand: number,
 *   agreed: number, unitCost: number | null, value: number | null, ageDays: number | null,
 *   writtenOff: number, writtenOffValue: number | null, costAbove: boolean, low: boolean }} PartnerRow
 */
/**
 * Reports → Partners: each partner item's sales, cost and profit in the period, and its stock now
 * (held, value, age) with what was written off in the period.
 * @returns {{ from: string, to: string, rows: PartnerRow[],
 *   partners: { partner: string, items: number, sales: number, cost: number, profit: number,
 *     value: number }[],
 *   totals: { sales: number, cost: number, profit: number, value: number, writtenOffValue: number } }}
 */
export function partnerReport(ledger, from, to, now = new Date()) {
  const inPeriod = (at) => {
    const day = businessDay(at);
    return day >= from && day <= to;
  };
  const rows = (ledger.partnerItems ?? []).map((item) => {
    const service = ledger.services.find((s) => s.id === item.id);
    const partner = ledger.customers.find((c) => c.id === item.customerId);
    let sold = 0,
      sales = 0,
      cost = 0,
      known = true,
      made = 0;
    for (const job of ledger.jobs ?? []) {
      if (job.productionStatus === 'Cancelled' || !inPeriod(job.createdAt)) continue;
      const own = job.partner?.itemId === item.id,
        build = job.partnerBuild?.itemId === item.id;
      if (!own && !build) continue;
      const c = jobCost(ledger, job);
      if (!c.known) known = false;
      cost += c.kobo;
      if (build) made += job.partnerBuild.quantity;
      else {
        sold += job.quantity ?? 0;
        sales += job.amount;
      }
    }
    const unit = partnerUnitCost(ledger, item);
    let writtenOff = 0;
    for (const m of item.moves ?? []) {
      if (!inPeriod(m.at)) continue;
      if (m.kind === 'set' && (m.quantity ?? 0) < 0) writtenOff += -m.quantity;
      if (m.kind === 'ended' && item.endRule === 'writeOff') writtenOff += m.onHand ?? 0;
    }
    return {
      id: item.id,
      partner: partner?.name ?? 'Partner',
      item: service?.description ?? 'Removed item',
      status: item.status,
      price: service?.price ?? 0,
      sold,
      sales,
      cost,
      known,
      profit: sales - cost,
      made,
      onHand: item.onHand,
      agreed: item.agreedStock,
      unitCost: unit,
      value: unit === null ? null : unit * item.onHand,
      ageDays: stockAgeDays(item, now),
      writtenOff,
      writtenOffValue: unit === null ? null : unit * writtenOff,
      costAbove: unit !== null && typeof service?.price === 'number' && unit > service.price,
      low: item.status !== 'ended' && item.onHand < item.refillAt,
    };
  });
  rows.sort((a, b) => a.partner.localeCompare(b.partner) || a.item.localeCompare(b.item));
  const sum = (key) => rows.reduce((n, r) => n + (r[key] ?? 0), 0);
  // One line per partner.
  const byPartner = new Map();
  for (const r of rows) {
    const g = byPartner.get(r.partner) ?? {
      partner: r.partner,
      items: 0,
      sales: 0,
      cost: 0,
      profit: 0,
      value: 0,
    };
    g.items += 1;
    g.sales += r.sales;
    g.cost += r.cost;
    g.profit += r.profit;
    g.value += r.value ?? 0;
    byPartner.set(r.partner, g);
  }
  return {
    from,
    to,
    rows,
    partners: [...byPartner.values()],
    totals: {
      sales: sum('sales'),
      cost: sum('cost'),
      profit: sum('profit'),
      value: sum('value'),
      writtenOffValue: sum('writtenOffValue'),
    },
  };
}

/** The report as sections for PDF and CSV. */
export function partnerSections(report, { money }) {
  const m = (v) => (v === null ? '—' : money(v));
  return [
    {
      title: 'By partner',
      columns: ['Partner', 'Items', 'Sales', 'Cost', 'Profit', 'Stock value held'],
      numeric: [1, 2, 3, 4, 5],
      rows: report.partners.map((p) => [
        p.partner,
        p.items,
        money(p.sales),
        money(p.cost),
        money(p.profit),
        money(p.value),
      ]),
    },
    {
      title: 'By item',
      columns: [
        'Partner',
        'Item',
        'Sold',
        'Sales',
        'Cost',
        'Profit',
        'On hand',
        'Stock value',
        'Oldest (days)',
        'Written off',
        'Cost of one',
        'Fixed price',
      ],
      numeric: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      rows: report.rows.map((r) => [
        `${r.partner}${r.status === 'ended' ? ' (ended)' : ''}`,
        r.item,
        r.sold,
        money(r.sales),
        `${money(r.cost)}${r.known ? '' : ' *'}`,
        money(r.profit),
        `${r.onHand} / ${r.agreed}`,
        m(r.value),
        r.ageDays ?? '—',
        r.writtenOff ? `${r.writtenOff} (${m(r.writtenOffValue)})` : '0',
        `${m(r.unitCost)}${r.costAbove ? ' (above price)' : ''}`,
        money(r.price),
      ]),
    },
  ];
}
