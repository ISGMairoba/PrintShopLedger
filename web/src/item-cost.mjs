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
import { HUNDRED, add, canonical, decimal, div, round12 } from './pricing-formulas.mjs';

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
 * The same in naira, exactly (12 places), for pricing templates; 0 when unknown.
 * @param {{ materials?: any[], services?: any[] }} ledger
 * @param {string | null | undefined} materialId
 * @param {string | null} [exceptId]
 */
export function materialRate(ledger, materialId, exceptId = null) {
  if (!materialId) return decimal('0');
  const own = ledger.materials?.find((m) => m.id === materialId)?.costPrice;
  if (typeof own === 'number') return round12(div(decimal(own), HUNDRED));
  const item = materialCostItem(ledger, materialId, exceptId);
  return item
    ? round12(div({ n: BigInt(item.costing.amount), d: 100n }, decimal(item.costing.per)))
    : decimal('0');
}

/**
 * An item's cost per unit, in kobo: { material, own, total, basis }. The material part never comes
 * from the item itself. total is null while any part is unknown.
 */
export function itemCostParts(ledger, service) {
  const costing = service?.costing;
  const ownKobo = hasAmount(costing) ? costing.amount / (costing.per || 1) : null;
  const material = service?.materialId ? materialKobo(ledger, service.materialId, service.id) : null;
  if (ownKobo !== null && !ownBasis(costing)) return { material, own: null, total: ownKobo, basis: 'total' };
  const needsMaterial = !!service?.materialId;
  if (ownKobo !== null)
    return {
      material,
      own: ownKobo,
      total: needsMaterial && material === null ? null : ownKobo + (material ?? 0),
      basis: 'own',
    };
  return { material, own: null, total: material, basis: 'material' };
}

/**
 * Change an item's cost method without changing its total by accident:
 * * to 'own' from a fixed total: the additional part is the total less the material's own cost, so the
 *   total stays; refused when the material's cost is unknown (or would come from this item);
 * * to 'material': drops the amount; changesTotal says the estimated cost moves;
 * * to 'total' from 'own': the amount becomes today's total, so the total stays (but stops following
 *   the material).
 * Returns { costing, before, after, changesTotal } or { error }.
 */
/**
 * @param {{ materials?: any[], services?: any[] }} ledger
 * @param {{ id: string, materialId?: string | null, materialOptions?: string[], costing?: any }} service
 * @param {'material' | 'own' | 'total'} to
 * @returns {{ costing?: any, before?: number | null, after?: number | null, changesTotal?: boolean, error?: string }}
 */
export function convertCost(ledger, service, to) {
  const from = costMethod(service);
  const parts = itemCostParts(ledger, service);
  const before = parts.total;
  const costing = service.costing ?? null;
  const key = costing?.key;
  const withKey = (extra) => ({ ...(key ? { key } : {}), ...extra });
  if (from === to) return { costing, before, after: before, changesTotal: false };
  const materialName = ledger.materials?.find((m) => m.id === service.materialId)?.name ?? 'The material';
  if (to === 'own') {
    if (!service.materialId) return { error: 'This item has no material: use a fixed total cost.' };
    if (parts.material === null)
      return {
        error: `Set ${materialName}'s cost price first. It has no cost of its own, so this item's total can't be split.`,
      };
    if (from === 'material')
      return {
        costing: withKey({ amount: 0, per: 1, basis: 'own' }),
        before,
        after: before,
        changesTotal: false,
      };
    const per = costing.per || 1;
    const amount = Math.round(costing.amount - parts.material * per);
    if (amount < 0)
      return {
        error: `${materialName} alone now costs more than this item's whole cost. Check the cost first.`,
      };
    const next = withKey({ amount, per, ...(costing.unit ? { unit: costing.unit } : {}), basis: 'own' });
    return {
      costing: next,
      before,
      after: itemCostParts(ledger, { ...service, costing: next }).total,
      changesTotal: false,
    };
  }
  if (to === 'material') {
    const next = key ? { key } : null;
    const after = itemCostParts(ledger, { ...service, costing: next }).total;
    return { costing: next, before, after, changesTotal: after !== before };
  }
  // to 'total'
  if (before === null) return { costing: key ? { key } : null, before, after: null, changesTotal: false };
  const per = costing?.per || 1;
  const next = withKey({
    amount: Math.round(before * per),
    per,
    ...(costing?.unit ? { unit: costing.unit } : {}),
  });
  return { costing: next, before, after: next.amount / per, changesTotal: false };
}

/** A cost's amount and quantity as the form shows them, exactly (₦5,000 for 1,500 units). */
export const costFields = (costing) =>
  hasAmount(costing)
    ? { amount: (costing.amount / 100).toFixed(2), per: String(costing.per ?? 1) }
    : { amount: '', per: '1' };
/**
 * The cost from the form, kept exactly as typed (no per-unit rounding). Returns null when no amount.
 * @param {{ amount: string, per: string }} fields
 * @param {{ key: string, basis?: 'own', unit?: string }} keep
 * @returns {{ key: string, amount: number, per: number, unit?: string, basis?: 'own' } | null}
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
  /** @type {{ key: string, amount: number, per: number, unit?: string, basis?: 'own' }} */
  const out = { key: keep.key, amount, per };
  if (keep.unit) out.unit = keep.unit;
  if (keep.basis === 'own') out.basis = 'own';
  return out;
}

/** Naira per unit (for pricing templates): own part + material for an own-part cost. */
export function templateRate(ledger, service, costRate) {
  const rate = costRate(service.costing);
  return ownBasis(service.costing)
    ? round12(add(rate, materialRate(ledger, service.materialId, service.id)))
    : rate;
}
export const rateText = (x) => canonical(x);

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
