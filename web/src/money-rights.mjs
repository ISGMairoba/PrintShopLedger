// The four money permissions (Business Settings → Pricing templates): see costs, change costs, change
// selling prices, see profit. General Manager and Developer always have all four; a branch can have its
// own setting. The server works them out the same way (private.money_rights) and has the last word.
import { branchesOf, settingsChain } from './branches.mjs';

/** @typedef {{ seeCosts: boolean, editCosts: boolean, editPrices: boolean, seeProfit: boolean }} MoneyRights */

export const ALL_RIGHTS = Object.freeze({
  seeCosts: true,
  editCosts: true,
  editPrices: true,
  seeProfit: true,
});
export const NO_RIGHTS = Object.freeze({
  seeCosts: false,
  editCosts: false,
  editPrices: false,
  seeProfit: false,
});

/** Each permission: where its ranks are kept, its name, and who can never have it. */
export const moneyPermissions = [
  { key: 'auditRanks', right: 'seeCosts', label: 'See costs', ranks: [1, 2, 3] },
  { key: 'costEditRanks', right: 'editCosts', label: 'Change costs', ranks: [2, 3] },
  { key: 'priceEditRanks', right: 'editPrices', label: 'Change selling prices', ranks: [2, 3] },
  { key: 'profitRanks', right: 'seeProfit', label: 'See profit', ranks: [1, 2, 3] },
];

/**
 * The ranks (below General Manager) with each permission, with what a missing setting means.
 * @returns {Record<string, number[]>}
 */
export function moneyRanks(pricing) {
  const see = pricing?.auditRanks ?? [3];
  const edit = pricing?.costEditRanks ?? see;
  return {
    auditRanks: [...see],
    // Changing a cost needs seeing it.
    costEditRanks: edit.filter((r) => r >= 2 && see.includes(r)),
    priceEditRanks: (pricing?.priceEditRanks ?? [2, 3]).filter((r) => r >= 2),
    profitRanks: [...(pricing?.profitRanks ?? see)],
  };
}

/** @returns {MoneyRights} */
export function rightsOf(pricing, rank) {
  if (rank >= 4) return { ...ALL_RIGHTS };
  const ranks = moneyRanks(pricing);
  return /** @type {MoneyRights} */ (
    Object.fromEntries(moneyPermissions.map(({ key, right }) => [right, ranks[key].includes(rank)]))
  );
}

function rightsAt(settings, branch, rank) {
  let pricing = settings?.pricing;
  if (settings?.branchSettings)
    for (const id of settingsChain(branchesOf(settings), branch))
      pricing = { ...pricing, ...settings.branchSettings[id]?.pricing?.pricing };
  return rightsOf(pricing, rank);
}

/**
 * What someone may do at a branch. Someone who works at every branch receives all their records, so
 * they have a right only when every branch gives it to their rank.
 * @param {any} settings the whole business's settings (not one branch's view of them)
 * @param {{ rank: number, branch: string, everyBranch?: boolean }} person everyBranch: they receive every
 *   branch's records (private.branch_view)
 * @returns {MoneyRights}
 */
export function moneyRights(settings, { rank, branch, everyBranch = false }) {
  if (rank >= 4) return { ...ALL_RIGHTS };
  if (rank < 1) return { ...NO_RIGHTS };
  const open = branchesOf(settings).filter((b) => !b.archived);
  const at = everyBranch ? open.map((b) => b.id) : [];
  const all = [branch, ...at].map((id) => rightsAt(settings, id, rank));
  return /** @type {MoneyRights} */ (
    Object.fromEntries(moneyPermissions.map(({ right }) => [right, all.every((r) => r[right])]))
  );
}

/** The same value, whatever order its fields come in (the server sorts them). */
const sorted = (v) =>
  Array.isArray(v)
    ? v.map(sorted)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sorted(v[k])]),
        )
      : v;
const same = (a, b) => JSON.stringify(sorted(a ?? null)) === JSON.stringify(sorted(b ?? null));
const listed = (value) => (Array.isArray(value) && value.length ? value : null);
const hasPrices = (d) => (d.price ?? 0) > 0 || !!listed(d.packPrices) || !!listed(d.priceTiers);

/**
 * Why someone can't make a change to an item or material ('' when they can), checked before it is saved
 * on the device so it never joins the offline queue. The server refuses the same changes
 * (private.assert_money_change) and keeps a stored cost that a change leaves out.
 * @param {MoneyRights} rights
 * @param {{ services: any[], materials: any[] }} ledger
 * @param {{ kind: string, data: any }[]} events in the order they are saved
 */
export function moneyChangesBlock(rights, ledger, events) {
  for (const { kind, data } of events) {
    if (kind.startsWith('service.')) {
      const was = ledger.services.find((s) => s.id === data.id);
      // The business's price: a device at a branch with its own prices shows the branch's.
      const base = was?.base ?? was;
      if (!rights.editPrices) {
        const refused =
          kind === 'service.created'
            ? hasPrices(data)
            : kind === 'service.updated'
              ? !!was &&
                (data.price !== base.price ||
                  (data.packPrices !== undefined &&
                    !same(listed(data.packPrices), listed(base.packPrices ?? was.packPrices))) ||
                  (data.priceTiers !== undefined &&
                    !same(listed(data.priceTiers), listed(base.priceTiers ?? was.priceTiers))) ||
                  (data.customPrice ?? !!was.customPrice) !== !!was.customPrice)
              : kind === 'service.display_set' &&
                data.listPrices !== undefined &&
                !same(data.listPrices, base?.listPrices ?? {});
        if (refused) return 'You can’t change selling prices. Ask someone who can.';
      }
      if (
        !rights.editCosts &&
        data.costing?.amount !== undefined &&
        (data.costing.amount !== was?.costing?.amount || data.costing.per !== was?.costing?.per)
      )
        return 'You can’t change costs. Ask someone who can.';
    } else if (
      (kind === 'material.created' || kind === 'material.updated') &&
      !rights.editCosts &&
      typeof data.costPrice === 'number' &&
      data.costPrice !== ledger.materials.find((m) => m.id === data.id)?.costPrice
    )
      return 'You can’t change costs. Ask someone who can.';
  }
  return '';
}
