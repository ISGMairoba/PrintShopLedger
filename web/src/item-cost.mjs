// An item's cost (owner, 26 Dec 2026): a material's cost is for that material; an item's own cost is
// what the item adds on top of its material (printing, labour, ink…), so its estimated cost follows
// the material's price. Paper ₦10 + Printing ₦15 = ₦25; when paper goes to ₦12 the item is ₦27.
// costing.basis 'own' = the amount is the item's own part; no basis = the amount is the whole cost
// (every cost set before this change, so nothing moves on its own).
import { HUNDRED, add, canonical, decimal, div, round12 } from './pricing-formulas.mjs';

/** Whether an item's cost is its own part on top of its material. */
export const ownBasis = (costing) => costing?.basis === 'own';

const hasAmount = (costing) => !!costing && costing.amount !== undefined && costing.amount !== null;
const byAge = (a, b) =>
  String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')) ||
  String(a.id).localeCompare(String(b.id));

/**
 * The item that gives a material its cost when the material has no cost price: the oldest active
 * item on that material with a whole cost (not an own-part cost). The server picks the same.
 */
export function materialCostItem(services, materialId) {
  return (
    services
      .filter(
        (s) => s.materialId === materialId && !s.archived && hasAmount(s.costing) && !ownBasis(s.costing),
      )
      .sort(byAge)[0] ?? null
  );
}

/** Kobo per unit of a material: its cost price, else its cost item's; null when none is set. */
export function materialKobo(ledger, materialId) {
  if (!materialId) return null;
  const own = ledger.materials?.find((m) => m.id === materialId)?.costPrice;
  if (typeof own === 'number') return own;
  const item = materialCostItem(ledger.services ?? [], materialId);
  return item ? item.costing.amount / (item.costing.per || 1) : null;
}

/** The same in naira, exactly (12 places), for pricing templates; 0 when none is set. */
export function materialRate(ledger, materialId) {
  if (!materialId) return decimal('0');
  const own = ledger.materials?.find((m) => m.id === materialId)?.costPrice;
  if (typeof own === 'number') return round12(div(decimal(own), HUNDRED));
  const item = materialCostItem(ledger.services ?? [], materialId);
  return item
    ? round12(div({ n: BigInt(item.costing.amount), d: 100n }, decimal(item.costing.per)))
    : decimal('0');
}

/**
 * An item's cost per unit, in kobo: { material, own, total, basis }.
 * basis: 'own' (own part + material), 'total' (a whole cost) or 'material' (only its material's).
 * total is null when nothing is known.
 */
export function itemCostParts(ledger, service) {
  const costing = service?.costing;
  const ownKobo = hasAmount(costing) ? costing.amount / (costing.per || 1) : null;
  const material = service?.materialId ? materialKobo(ledger, service.materialId) : null;
  if (ownKobo !== null && !ownBasis(costing)) return { material, own: null, total: ownKobo, basis: 'total' };
  if (ownKobo !== null) return { material, own: ownKobo, total: ownKobo + (material ?? 0), basis: 'own' };
  return { material, own: null, total: material, basis: 'material' };
}

/** Naira per unit as text (for pricing templates): own part + material for an own-part cost. */
export function templateRate(ledger, service, costRate) {
  const rate = costRate(service.costing);
  return ownBasis(service.costing) ? round12(add(rate, materialRate(ledger, service.materialId))) : rate;
}
export const rateText = (x) => canonical(x);
