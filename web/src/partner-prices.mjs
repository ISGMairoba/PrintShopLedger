// The agreement belongs to a customer and configuration, never to the shared catalogue item.
import { tierPrice } from './price-tiers.mjs';
import { packTotal, usesPacks } from './pack-prices.mjs';
import { featureOn } from './business-type.mjs';

let enabled = false;
let requireStock = false;
export function setPartnerPricing(settings) {
  enabled = featureOn(settings, 'Partners');
  requireStock = featureOn(settings, 'Partner stock required');
}

export const hasPartnerStock = (ledger, id) =>
  (ledger.partnerItems ?? []).some((p) => p.customerId === id && p.status !== 'ended');

export const partnerEligible = (ledger, id) =>
  enabled && !!id && (!requireStock || hasPartnerStock(ledger, id));

/** @param {import("./types").Ledger} ledger */
export function checkoutServices(ledger) {
  return ledger.services.filter(
    (s) =>
      !s.archived &&
      !s.private &&
      (s.materialId === null || ledger.materials.some((m) => m.id === s.materialId && !m.archived)),
  );
}
const same = (a, b) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => a[key] === b[key]);

export function partnerRate(ledger, customerId, serviceId, snapshot = null) {
  if (!partnerEligible(ledger, customerId) || snapshot?.template.custom) return;
  return ledger.partnerPrices?.find(
    (rate) =>
      !rate.ended &&
      rate.customerId === customerId &&
      rate.serviceId === serviceId &&
      rate.template === !!snapshot &&
      same(rate.inputs, snapshot?.inputs ?? {}) &&
      same(rate.variantPicks, snapshot?.variantPicks ?? {}),
  );
}

export function validBatch(n) {
  return Number.isInteger(n) && n >= 1 && n <= 1000000;
}
export function batchPreview(service, material, quote, size) {
  if (!validBatch(size)) return null;
  if (quote) return { total: quote.amount, unit: Math.round(quote.amount / size) };
  if (!service || service.customPrice) return null;
  const unit = tierPrice(service.price, service.priceTiers, size);
  if (material?.requireSize) return { unit, total: null };
  const total = usesPacks(service, material) ? packTotal(unit, service.packPrices, size) : unit * size;
  return Number.isSafeInteger(total) ? { total, unit: Math.round(total / size) } : null;
}
export function savePartnerRate(ledger, data) {
  const prices = ledger.partnerPrices ?? [];
  const old = prices.find((r) => r.id === data.id);
  if ((old?.version ?? 0) !== data.baseVersion || old?.ended) throw Error('Reopen the latest partner price.');
  if (!data.ended) {
    if (data.batchSize !== undefined && !validBatch(data.batchSize)) throw Error('Enter a valid batch size.');
    if (!partnerEligible(ledger, data.customerId)) throw Error('An active stock agreement is required.');
    if (!Number.isSafeInteger(data.price) || data.price <= 0 || data.price > 1e11)
      throw Error('Enter a valid fixed price.');
    if (
      prices.some(
        (r) =>
          r.id !== data.id &&
          !r.ended &&
          r.customerId === data.customerId &&
          r.serviceId === data.serviceId &&
          r.template === data.template &&
          same(r.inputs, data.inputs) &&
          same(r.variantPicks, data.variantPicks),
      )
    )
      throw Error('Edit the existing price for this configuration.');
  }
  const next = { ...data, version: data.baseVersion + 1 };
  return { ...ledger, partnerPrices: [...prices.filter((r) => r.id !== data.id), next] };
}
