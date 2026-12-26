// An item's cost (owner, 26 Dec 2026; audit C1–C3 and the owner's decisions of 02:59).
//
// A material's cost is for that material. An item's cost is one of three methods, chosen on purpose:
// * 'material': material cost only — follows its material's cost (no amount stored);
// * 'own': material + additional cost — the amount is what the item adds (printing, labour, ink…),
//   so Paper ₦10 + Printing ₦15 = ₦25, and ₦27 when paper goes to ₦12 (costing.basis 'own');
// * 'total': fixed total cost — the amount is the whole cost (every cost set before this change).
// Nothing is guessed: a missing cost stays unknown (null), never ₦0, and sales go on.
//
// Borrowed material costs: an existing material with no cost price of its own still takes its cost
// from the oldest item on it with a fixed total cost, so today's figures don't move. A new material
// never borrows (ownCostOnly), and once a material has had its own cost price it never borrows again.
// An item never borrows from itself. The server does the same (tpl_material_rate, cost_rates_for).
import { HUNDRED, add, decimal, div, mul, round12, sub } from './pricing-formulas.mjs';

/** Whether an item's cost is its own part on top of its material. */
export const ownBasis = (costing) => costing?.basis === 'own';

const hasAmount = (costing) => !!costing && costing.amount !== undefined && costing.amount !== null;
const byAge = (a, b) =>
  String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')) ||
  String(a.id).localeCompare(String(b.id));

/** An item's cost method, read from what is stored. */
export function costMethod(service) {
  const costing = service?.costing;
  if (hasAmount(costing)) return ownBasis(costing) ? 'own' : 'total';
  return service?.materialId || service?.materialOptions?.length ? 'material' : 'total';
}
export const costMethodLabels = {
  material: 'Material cost only',
  own: 'Material + additional cost',
  total: 'Fixed total cost',
};

/**
 * The item a material borrows its cost from: the oldest active item on it with a fixed total cost,
 * never `exceptId` (an item is never its own material's cost). Only existing materials borrow.
 * @param {{ materials?: any[], services?: any[] }} ledger
 * @param {string} materialId
 * @param {string | null} [exceptId]
 */
export function materialCostItem(ledger, materialId, exceptId = null) {
  const material = ledger.materials?.find((m) => m.id === materialId);
  if (material?.ownCostOnly || typeof material?.costPrice === 'number') return null;
  return (
    (ledger.services ?? [])
      .filter(
        (s) =>
          s.materialId === materialId &&
          s.id !== exceptId &&
          !s.archived &&
          hasAmount(s.costing) &&
          !ownBasis(s.costing),
      )
      .sort(byAge)[0] ?? null
  );
}

/**
 * Where a material's cost comes from: { kobo, source: 'own' | 'borrowed' | null, item } —
 * its own cost price, or borrowed from an item (named), or unknown.
 * @param {{ materials?: any[], services?: any[] }} ledger
 * @param {string} materialId
 * @param {string | null} [exceptId]
 * @returns {{ kobo: number | null, source: 'own' | 'borrowed' | null, item: string | null }}
 */
export function materialCostSource(ledger, materialId, exceptId = null) {
  const own = ledger.materials?.find((m) => m.id === materialId)?.costPrice;
  if (typeof own === 'number') return { kobo: own, source: 'own', item: null };
  const item = materialId ? materialCostItem(ledger, materialId, exceptId) : null;
  return item
    ? { kobo: item.costing.amount / (item.costing.per || 1), source: 'borrowed', item: item.description }
    : { kobo: null, source: null, item: null };
}

/**
 * Kobo per unit of a material, or null when unknown.
 * @param {{ materials?: any[], services?: any[] }} ledger
 * @param {string | null | undefined} materialId
 * @param {string | null} [exceptId]
 */
export const materialKobo = (ledger, materialId, exceptId = null) =>
  materialId ? materialCostSource(ledger, materialId, exceptId).kobo : null;

/**
 * The same in naira, exactly (12 places), for pricing templates; null when unknown.
 * @param {{ materials?: any[], services?: any[] }} ledger
 * @param {string | null | undefined} materialId
 * @param {string | null} [exceptId]
 */
export function knownMaterialRate(ledger, materialId, exceptId = null) {
  if (!materialId) return null;
  const own = ledger.materials?.find((m) => m.id === materialId)?.costPrice;
  if (typeof own === 'number') return round12(div(decimal(own), HUNDRED));
  const item = materialCostItem(ledger, materialId, exceptId);
  return item ? round12(div({ n: BigInt(item.costing.amount), d: 100n }, decimal(item.costing.per))) : null;
}
/** As knownMaterialRate, with 0 while unknown. */
export const materialRate = (ledger, materialId, exceptId = null) =>
  knownMaterialRate(ledger, materialId, exceptId) ?? decimal('0');

/**
 * An item's cost per unit, in kobo: { material, own, total, basis }. The material part never comes
 * from the item itself. total is null while any part is unknown.
 */
export function itemCostParts(ledger, service) {
  const costing = service?.costing;
  const ownKobo = hasAmount(costing) ? costing.amount / (costing.per || 1) : null;
  const material = service?.materialId ? materialKobo(ledger, service.materialId, service.id) : null;
  if (ownKobo !== null && !ownBasis(costing)) return { material, own: null, total: ownKobo, basis: 'total' };
  // A choice of materials: its cost is known once the material used is confirmed.
  const needsMaterial = !!service?.materialId || !!service?.materialOptions?.length;
  if (ownKobo !== null)
    return {
      material,
      own: ownKobo,
      total: needsMaterial && material === null ? null : ownKobo + (material ?? 0),
      basis: 'own',
    };
  return { material, own: null, total: material, basis: 'material' };
}

// ---- Changing the method, exactly. Unit costs are fractions (₦5,000 for 1,500 sheets has no exact
// decimal), so conversions work in fractions and pick an amount and quantity that keep them.
const MAX_AMOUNT = 100000000000n;
const gcd = (a, b) => (b ? gcd(b, a % b) : a < 0n ? -a : a);
const reduce = (x) => {
  const g = gcd(x.n, x.d) || 1n;
  return { n: x.n / g, d: x.d / g };
};
const toFloat = (x) => {
  const whole = x.n / x.d;
  return Number(whole) + Number(x.n - whole * x.d) / Number(x.d);
};
const costingFraction = (costing) =>
  reduce(div({ n: BigInt(costing.amount), d: 1n }, decimal(costing.per || 1)));
/**
 * A cost price in kobo per unit as an amount and quantity: 333.3333333333 → 1000 kobo for 3. Cost
 * prices keep 10 decimal places, so a bulk price comes back as the fraction it was.
 * @returns {{ amount: number, per: number } | null} null when no small quantity gives a whole amount
 */
export function costPriceParts(costPrice) {
  for (let per = 1; per <= 10000; per++) {
    const amount = costPrice * per;
    // What rounding to 10 places can account for, and no more.
    if (Math.abs(amount - Math.round(amount)) <= per * 6e-11 + amount * 1e-15)
      return { amount: Math.round(amount), per };
  }
  return null;
}
/** Kobo per unit for an amount and quantity, to the 10 decimal places a cost price keeps. */
export const unitCostPrice = (amount, per) => Number((amount / (per || 1)).toFixed(10));
const materialFraction = (ledger, materialId, exceptId) => {
  const source = materialCostSource(ledger, materialId, exceptId);
  if (source.kobo === null) return null;
  if (source.source === 'borrowed')
    return costingFraction(materialCostItem(ledger, materialId, exceptId).costing);
  const parts = costPriceParts(source.kobo);
  return parts
    ? reduce({ n: BigInt(parts.amount), d: BigInt(parts.per) })
    : reduce(decimal(source.kobo.toFixed(10)));
};
/** An amount (whole kobo) and quantity for a unit cost: exact when one exists, else the nearest. */
function amountFor(rate, pers) {
  const fits = (n) => n <= MAX_AMOUNT;
  for (const per of pers) {
    const total = mul(rate, decimal(per));
    if (total.n % total.d === 0n && fits(total.n / total.d))
      return { amount: Number(total.n / total.d), per };
  }
  const exact = reduce(rate);
  if (exact.d <= 1000000n && fits(exact.n)) return { amount: Number(exact.n), per: Number(exact.d) };
  return { amount: Math.round(toFloat(mul(rate, decimal(pers[0])))), per: pers[0] };
}

/**
 * Change an item's cost method without changing its total by accident:
 * * to 'own' from a fixed total: the additional part is the total less the material's own cost, so the
 *   total stays; refused when the material's cost is unknown (or would come from this item);
 * * to 'total': the amount becomes today's total (from 'material' too, so the form starts from the
 *   material's cost); from 'own' it is refused while the material's cost is unknown;
 * * to 'material': drops the amount.
 * changesTotal: the estimated cost moves at all (even by a fraction of a kobo, when no exact amount
 * exists), or an additional cost is dropped: it needs a confirmation. difference: by how much a unit.
 * @param {{ materials?: any[], services?: any[] }} ledger
 * @param {{ id: string, materialId?: string | null, materialOptions?: string[], costing?: any }} service
 * @param {'material' | 'own' | 'total'} to
 * @returns {{ costing?: any, before?: number | null, after?: number | null, difference?: number | null, dropped?: number, changesTotal?: boolean, error?: string }}
 */
export function convertCost(ledger, service, to) {
  const from = costMethod(service);
  const costing = service.costing ?? null;
  const own = hasAmount(costing) ? costingFraction(costing) : null;
  const material = service.materialId ? materialFraction(ledger, service.materialId, service.id) : null;
  const total = (method, amount) =>
    method === 'total'
      ? amount
      : material === null
        ? null
        : method === 'own'
          ? add(material, amount)
          : material;
  const before = total(from, own);
  const done = (next, dropped = 0) => {
    const after = total(to, next && hasAmount(next) ? costingFraction(next) : null);
    const difference = before && after ? reduce(sub(after, before)) : null;
    return {
      costing: next,
      before: before && toFloat(before),
      after: after && toFloat(after),
      difference: difference && toFloat(difference),
      ...(dropped ? { dropped } : {}),
      changesTotal: !!dropped || (difference ? difference.n !== 0n : !!before !== !!after),
    };
  };
  const make = (rate, extra = {}) => {
    const lender = material && materialCostItem(ledger, service.materialId, service.id);
    const pers = [costing?.per || 1, ...(lender ? [lender.costing.per || 1] : [])];
    const { amount, per } = amountFor(rate, pers);
    return {
      ...(costing?.key ? { key: costing.key } : {}),
      amount,
      per,
      // "Bought as" names the quantity, so it goes when the quantity changes.
      ...(costing?.unit && per === costing.per ? { unit: costing.unit } : {}),
      ...extra,
    };
  };
  if (from === to)
    return {
      costing,
      before: before && toFloat(before),
      after: before && toFloat(before),
      changesTotal: false,
    };
  const materialName = ledger.materials?.find((m) => m.id === service.materialId)?.name ?? 'The material';
  if (to === 'own') {
    if (!service.materialId) return { error: 'This item has no material: use a fixed total cost.' };
    if (from === 'material') return done(make({ n: 0n, d: 1n }, { basis: 'own' }));
    if (material === null)
      return {
        error: `Set ${materialName}'s cost price first. It has no cost of its own, so this item's total can't be split.`,
      };
    const part = sub(own, material);
    if (part.n < 0n)
      return {
        error: `${materialName} alone now costs more than this item's whole cost. Check the cost first.`,
      };
    return done(make(part, { basis: 'own' }));
  }
  if (to === 'material')
    return done(costing?.key ? { key: costing.key } : null, from === 'own' && own.n > 0n ? toFloat(own) : 0);
  // to 'total'
  if (before === null) {
    if (from === 'own' && own.n > 0n)
      return {
        error: `Set ${materialName}'s cost price first. Without it this item's whole cost is not known.`,
      };
    return done(costing?.key ? { key: costing.key } : null);
  }
  return done(make(before));
}

/** Whether two costings say the same (whatever order their parts are kept in). */
export const sameCosting = (a, b) =>
  ['key', 'amount', 'per', 'unit', 'basis'].every((k) => (a?.[k] ?? null) === (b?.[k] ?? null));

/** A material's cost price as the form shows it: an amount for a quantity, exactly when possible. */
export function materialCostFields(costPrice) {
  if (typeof costPrice !== 'number') return { amount: '', per: '1' };
  const parts = costPriceParts(costPrice) ?? { amount: Math.round(costPrice), per: 1 };
  return { amount: (parts.amount / 100).toFixed(2), per: String(parts.per) };
}
/**
 * The cost price (kobo per unit) from the form: null when empty, and the one it had when nothing was
 * typed, so opening and saving never rounds it.
 * @param {{ amount: string, per: string }} fields
 * @param {number | null | undefined} current
 * @returns {number | null}
 */
export function costPriceFromFields(fields, current) {
  const text = String(fields.amount ?? '').trim();
  if (!text) return null;
  const amount = Math.round(Number(text.replace(/,/g, '')) * 100);
  const per = Number(fields.per || 1);
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw Error('Enter the cost price, with at most two decimal places.');
  if (!Number.isFinite(per) || per <= 0) throw Error('Enter how many units the cost price is for.');
  const shown = materialCostFields(current);
  if (
    typeof current === 'number' &&
    amount === Math.round(Number(shown.amount) * 100) &&
    per === Number(shown.per)
  )
    return current;
  return unitCostPrice(amount, per);
}

/** A cost's amount and quantity as the form shows them, exactly (₦5,000 for 1,500 units). */
export const costFields = (costing) =>
  hasAmount(costing)
    ? { amount: (costing.amount / 100).toFixed(2), per: String(costing.per ?? 1) }
    : { amount: '', per: '1' };
/**
 * The cost from the form, kept exactly as typed (no per-unit rounding). Returns null when no amount.
 * @param {{ amount: string, per: string }} fields
 * @param {{ key?: string, basis?: 'own', unit?: string }} keep
 * @returns {{ key?: string, amount: number, per: number, unit?: string, basis?: 'own' } | null}
 */
export function costingFromFields(fields, keep) {
  const text = String(fields.amount ?? '').trim();
  if (!text) return null;
  const amount = Math.round(Number(text.replace(/,/g, '')) * 100);
  const per = Number(fields.per || 1);
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw Error('Enter the cost, with at most two decimal places.');
  if (!Number.isFinite(per) || per <= 0 || Math.round(per * 1000) / 1000 !== per)
    throw Error('Units per cost must be more than 0, with up to 3 decimal places.');
  /** @type {{ key?: string, amount: number, per: number, unit?: string, basis?: 'own' }} */
  const out = { ...(keep.key ? { key: keep.key } : {}), amount, per };
  if (keep.unit) out.unit = keep.unit;
  if (keep.basis === 'own') out.basis = 'own';
  return out;
}

/**
 * What a formula gets for an item's cost, in naira per unit: { rate, unknown }. Material cost only is
 * its material's cost; Material + additional adds it. A part that is not known counts as 0 so prices
 * can still be worked out, and unknown says so (the profit is incomplete). The server's tpl_ref does
 * the same.
 */
export function templateCost(ledger, service, costRate) {
  const costing = service.costing;
  if (hasAmount(costing) && !ownBasis(costing)) return { rate: costRate(costing), unknown: false };
  const material = knownMaterialRate(ledger, service.materialId, service.id);
  const own = hasAmount(costing) ? costRate(costing) : decimal('0');
  return {
    rate: material ? round12(add(own, material)) : own,
    unknown:
      material === null && (!hasAmount(costing) || !!service.materialId || !!service.materialOptions?.length),
  };
}

/**
 * Existing materials that still borrow their cost from an item, for review (Materials page).
 * @template {{ id: string, archived?: boolean }} M
 * @param {{ materials?: M[], services?: any[] }} ledger
 * @returns {{ material: M, kobo: number | null, source: 'own' | 'borrowed' | null, item: string | null }[]}
 */
export function borrowedMaterials(ledger) {
  return (ledger.materials ?? [])
    .filter((m) => !m.archived)
    .map((m) => ({ material: m, ...materialCostSource(ledger, m.id) }))
    .filter((x) => x.source === 'borrowed');
}
