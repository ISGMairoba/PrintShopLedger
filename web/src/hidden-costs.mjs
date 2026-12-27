// A copy without costs. The server leaves costs out for someone who may not see them and says so
// (ledger.moneyHidden); what pricing a template offline needs comes in a short list of its own
// (ledger.templateCosts: private.template_costs). Here that list is put back where pricing looks, and
// every other cost is marked hidden, so a missing cost is never read as "none" and never as ₦0.

/** Shown when a price can't be worked out here because it uses a cost this person is not given. */
export const HIDDEN_COST = 'This price uses a cost you can’t see. Ask someone who can see costs to price it.';

/**
 * The ledger with its hidden costs marked. Safe to run again: the marks come from the lists each time.
 * Also covers rows kept from this device's own older copy (projectPending).
 * @template {Record<string, any>} T
 * @param {T} ledger
 * @returns {T}
 */
export function markHiddenCosts(ledger) {
  if (!ledger?.moneyHidden?.costs) return ledger;
  const given = new Map((ledger.templateCosts ?? []).map((c) => [c.id, c]));
  return {
    ...ledger,
    services: (ledger.services ?? []).map((s) => {
      const known = given.get(s.id);
      if (known) return { ...s, costing: known.costing ?? null, costHidden: false };
      return { ...s, costing: s.costing?.key ? { key: s.costing.key } : null, costHidden: true };
    }),
    materials: (ledger.materials ?? []).map((m) => {
      const { costPrice: _cost, ...rest } = m;
      const known = given.get(m.id);
      if (!known) return { ...rest, costHidden: true };
      return {
        ...rest,
        ...(typeof known.costPrice === 'number' ? { costPrice: known.costPrice } : {}),
        ...(known.ownCostOnly ? { ownCostOnly: true } : {}),
        costHidden: false,
      };
    }),
  };
}

/** Whether pricing this item needs a cost this device was not given. */
export const costIsHidden = (ledger, service) =>
  !!service?.costHidden ||
  (!!service?.materialId && !!ledger.materials?.find((m) => m.id === service.materialId)?.costHidden);
