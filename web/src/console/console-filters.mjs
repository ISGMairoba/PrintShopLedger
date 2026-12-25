// Finding things in the console (console audit C-14, C-23): business filters and sort, and
// activity log filters. Pure, so they are tested without a browser.
const DAY = 24 * 60 * 60 * 1000;

/** Business list filters: what each one keeps. */
export const businessShows = {
  '': () => true,
  problems: (b) => (b.problems ?? 0) > 0,
  renewing: (b, now) => {
    const ends = Date.parse(b.expiresAt ?? '');
    return ends > now && ends - now <= 14 * DAY;
  },
  lapsed: (b) => ['grace', 'expired', 'suspended'].includes(b.subscription ?? ''),
  quiet: (b, now) => !b.lastActivity || now - Date.parse(b.lastActivity) > 7 * DAY,
};

const sorters = {
  name: (a, b) => a.name.localeCompare(b.name),
  activity: (a, b) => (Date.parse(b.lastActivity ?? '') || 0) - (Date.parse(a.lastActivity ?? '') || 0),
  sales: (a, b) => (b.sales30 ?? 0) - (a.sales30 ?? 0),
  // Soonest end date first; businesses with none last.
  renews: (a, b) => (Date.parse(a.expiresAt ?? '') || Infinity) - (Date.parse(b.expiresAt ?? '') || Infinity),
};

/**
 * @param {any[]} list
 * @param {{ query?: string, show?: keyof typeof businessShows, sort?: keyof typeof sorters }} options
 */
export function findBusinesses(list, { query = '', show = '', sort = 'name' } = {}, now = Date.now()) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const keep = businessShows[show] ?? businessShows[''];
  return list
    .filter((b) => {
      const text = `${b.name} ${b.ownerEmail ?? ''} ${b.plan ?? ''}`.toLowerCase();
      return words.every((w) => text.includes(w)) && keep(b, now);
    })
    .sort((a, b) => (sorters[sort] ?? sorters.name)(a, b) || a.name.localeCompare(b.name));
}

/**
 * Activity log filters: business, person, kind of action (its first part, e.g. "staff"), and words
 * found in the action's label, reason or details.
 * @param {any[]} rows
 * @param {{ shopId?: string, actor?: string, kind?: string, query?: string }} options
 * @param {Record<string, string>} labels
 */
export function findActivity(rows, { shopId = '', actor = '', kind = '', query = '' } = {}, labels = {}) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((a) => {
    if (shopId && a.shopId !== shopId) return false;
    if (actor && a.actorName !== actor) return false;
    if (kind && a.action.split('.')[0] !== kind) return false;
    if (!words.length) return true;
    const details = JSON.stringify(a.details ?? {});
    const label = labels[a.action] ?? a.action;
    const text = `${label} ${a.reason ?? ''} ${a.business ?? ''} ${details}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
