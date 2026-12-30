// Branches of one business (see the project plan plans/branches.md). The business keeps one set of
// records; every record made at a branch is tagged with it on the server. A business without
// branches has one implicit "Main branch" (id 'main'), so nothing changes until a second is added.
/**
 * A branch or store. type: what the branch does (retail, print or both; left out = the business's
 * type). prices: 'own' = the branch sets its own prices, 'main' = it uses the main branch's (left out
 * = the business's older branchPricing setting). sells: 'chosen' = only the items picked for it
 * (each item lists the branches in soldAt), 'all' or left out = every item.
 * customers: 'own' = the branch has its own customers only; 'shared' or left out = the customer
 * list is shared (its Customers page shows those who bought there or were added there).
 * @typedef {{ id: string, name: string, address: string, phone: string, archived: boolean, inheritFrom?: string, walletTransfers?: boolean, staffRoles?: Record<string, number>, kind?: 'branch' | 'store', type?: 'both' | 'print' | 'retail', prices?: 'main' | 'own', sells?: 'all' | 'chosen' | 'inherit', customers?: 'shared' | 'own' }} Branch
 */
export const MAIN = 'main';
const ID = /^(main|b-[a-z0-9]{6,20})$/;

/** A new branch id. */
export const newBranchId = () => `b-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;

/** Checked, tidied branch list. The first branch is always the main one. */
export function validateBranches(input) {
  const list = input === undefined || input === null ? [] : input;
  if (!Array.isArray(list) || list.length > 50) throw Error('Invalid branches.');
  const seen = new Set();
  const names = new Set();
  const out = list.map((b, i) => {
    if (!b || typeof b !== 'object') throw Error('Invalid branches.');
    const id = String(b.id ?? '');
    if (!ID.test(id) || seen.has(id)) throw Error('Invalid branches.');
    if ((i === 0) !== (id === MAIN)) throw Error('The first branch must be the main branch.');
    seen.add(id);
    const name = String(b.name ?? '').trim();
    if (!name || name.length > 80) throw Error('Give every branch a name of up to 80 characters.');
    if (names.has(name.toLowerCase())) throw Error('Two branches cannot have the same name.');
    names.add(name.toLowerCase());
    const archived = !!b.archived;
    if (archived && id === MAIN) throw Error('The main branch cannot be archived.');
    const kind = b.kind === 'store' ? 'store' : 'branch';
    if (kind === 'store' && id === MAIN) throw Error('The main branch cannot be a store.');
    if (b.type !== undefined && !['both', 'print', 'retail'].includes(b.type))
      throw Error('Choose what each branch does.');
    if (b.prices !== undefined && !['main', 'own'].includes(b.prices))
      throw Error('Choose how each branch prices items.');
    if (b.sells !== undefined && !['all', 'chosen', 'inherit'].includes(b.sells))
      throw Error('Choose which items each branch sells.');
    if (b.customers !== undefined && !['shared', 'own'].includes(b.customers))
      throw Error('Choose whether each branch shares customers.');
    if (b.inheritFrom && (kind === 'store' || !ID.test(b.inheritFrom)))
      throw Error('Choose a valid source for branch settings.');
    if (b.sells === 'inherit' && !b.inheritFrom)
      throw Error('Choose a parent branch before inheriting items.');
    const staffRoles = b.staffRoles ?? {};
    if (
      Array.isArray(staffRoles) ||
      typeof staffRoles !== 'object' ||
      Object.keys(staffRoles).length > 500 ||
      Object.entries(staffRoles).some(
        ([user, level]) => !/^[0-9a-f-]{36}$/.test(user) || ![1, 2].includes(level),
      )
    )
      throw Error('Choose a valid staff role.');
    const sales = kind === 'branch';
    return {
      ...(kind === 'store' ? { kind } : {}),
      ...(b.inheritFrom ? { inheritFrom: String(b.inheritFrom) } : {}),
      ...(Object.keys(staffRoles).length ? { staffRoles: { ...staffRoles } } : {}),
      ...(sales && b.walletTransfers === true && b.customers !== 'own' ? { walletTransfers: true } : {}),
      ...(sales && b.type ? { type: b.type } : {}),
      ...(sales && id !== MAIN && b.prices ? { prices: b.prices } : {}),
      ...(sales && (b.sells === 'chosen' || b.sells === 'inherit') ? { sells: b.sells } : {}),
      ...(sales && id !== MAIN && b.customers === 'own' ? { customers: 'own' } : {}),
      id,
      name,
      address: String(b.address ?? '')
        .trim()
        .slice(0, 300),
      phone: String(b.phone ?? '')
        .trim()
        .slice(0, 80),
      archived,
    };
  });
  for (const branch of out) settingsChain(out, branch.id);
  return out;
}

/** Resolve organisation → parent branches → location. Never traverse an invalid link. */
export function settingsChain(branches, id) {
  const byId = new Map(branches.map((b) => [b.id, b]));
  const visited = new Set();
  let current = byId.get(id);
  while (current) {
    if (visited.has(current.id)) throw Error('Branch settings cannot form a loop. Choose another source.');
    visited.add(current.id);
    if (!current.inheritFrom) break;
    const parent = byId.get(current.inheritFrom);
    if (!parent || parent.kind === 'store' || (parent.archived && !current.archived))
      throw Error(`Choose an open branch or organisation defaults for ${current.name} before saving.`);
    current = parent;
  }
  return [...visited].reverse();
}

/** Which branches each staff member may work in: { [memberId]: ['main', 'b-…'] or ['*'] }. */
export function validateBranchAccess(input, branches = []) {
  const value = input === undefined || input === null ? {} : input;
  if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 500)
    throw Error('Invalid branch access.');
  const ids = new Set([MAIN, ...branches.map((b) => b.id)]);
  const out = {};
  for (const [member, list] of Object.entries(value)) {
    if (!/^[0-9a-f-]{36}$/i.test(member) || !Array.isArray(list)) throw Error('Invalid branch access.');
    const clean = list.includes('*') ? ['*'] : [...new Set(list.map(String))].filter((id) => ids.has(id));
    if (clean.length) out[member] = clean;
  }
  return out;
}

/**
 * The business's branches, with the implicit main branch when none are set.
 * @param {{ branches?: Branch[] } | null | undefined} settings
 * @returns {Branch[]}
 */
export function branchesOf(settings) {
  const list = settings?.branches ?? [];
  if (list.length) return list;
  return [{ id: MAIN, name: 'Main branch', address: '', phone: '', archived: false }];
}
/** Keep closed locations separate in history, matching private.branch_view. */
export const hasBranches = (settings) => branchesOf(settings).length > 1;

/**
 * The branches a staff member may work in (active ones only). Developers and staff given every
 * branch ('*') may use all; anyone not listed works in the main branch.
 * @param {{ branches?: Branch[], branchAccess?: Record<string, string[]> } | null | undefined} settings
 * @param {string} memberId
 * @returns {Branch[]}
 */
export function allowedBranches(settings, memberId, accessLevel = 0) {
  const active = branchesOf(settings).filter((b) => !b.archived);
  const access = settings?.branchAccess?.[memberId];
  if (accessLevel >= 4 || access?.includes('*')) return active;
  const list = access?.length ? access : [MAIN];
  return active.filter((b) => list.includes(b.id));
}
/** Whether this staff member sees every branch (the business owner). */
export const seesAllBranches = (settings, memberId, accessLevel = 0) =>
  accessLevel >= 4 || !!settings?.branchAccess?.[memberId]?.includes('*');

/** The branch record (null when the id is unknown). */
export const branchOf = (settings, id) => branchesOf(settings).find((b) => b.id === (id || MAIN)) ?? null;

/** Whether a branch (not main) sets its own prices: its own choice, or the business's older setting. */
export function ownPrices(settings, id) {
  if (!id || id === MAIN) return false;
  const b = branchOf(settings, id);
  if (!b || b.kind === 'store') return false;
  return b.prices ? b.prices === 'own' : settings?.branchPricing === 'perBranch';
}

/**
 * The branches a branch's catalogue comes through, itself first and the source last. Follow only
 * explicit catalogue links: a settings link alone never changes the items sold.
 * @returns {string[]}
 */
export function cataloguePath(settings, id) {
  const branches = branchesOf(settings);
  const path = [id || MAIN];
  while (true) {
    const node = branches.find((b) => b.id === path[path.length - 1]);
    if (!node || node.sells !== 'inherit') return path;
    if (!node.inheritFrom || path.includes(node.inheritFrom)) throw Error('Invalid catalogue link.');
    path.push(node.inheritFrom);
  }
}
/** The branch whose list of items a branch sells. */
export const catalogueSource = (settings, id) => /** @type {string} */ (cataloguePath(settings, id).at(-1));
/** Only a branch with its own list automatically adds items created here to that list. */
export const sellsChosen = (settings, id) => branchOf(settings, id)?.sells === 'chosen';

/** Whether a branch keeps its own customers (not shared with the other branches). */
export const ownCustomers = (settings, id) => branchOf(settings, id)?.customers === 'own';

/**
 * Customers as a branch sees them (records already this branch's, see branchLedger):
 * * creditLimit is the branch's own limit (creditLimits[branch]; the customer's limit until set),
 *   with the customer's own kept in baseCreditLimit;
 * * workedHere: added at this branch, added to it by phone number (linkedBranches), or has any
 *   job, sale, payment or quotation here (the Customers page lists these; checkouts can still
 *   find every shared customer);
 * * a branch with its own customers sees only those.
 * @template T
 * @param {T} ledger
 * @returns {T}
 */
export function branchCustomersLedger(ledger, settings, id) {
  const l = /** @type {any} */ (ledger);
  const here = id || MAIN;
  const worked = new Set();
  for (const key of ['jobs', 'checkouts', 'payments', 'quotations'])
    for (const r of l[key] ?? []) if (r.customerId) worked.add(r.customerId);
  const customers = (l.customers ?? [])
    .map((c) => {
      const own = here === MAIN ? undefined : c.creditLimits?.[here];
      return {
        ...c,
        baseCreditLimit: c.creditLimit ?? 0,
        creditLimit: Number.isFinite(own) ? own : (c.creditLimit ?? 0),
        workedHere: (c.branchId || MAIN) === here || worked.has(c.id) || !!c.linkedBranches?.includes(here),
      };
    })
    .filter((c) => !ownCustomers(settings, here) || c.workedHere);
  return /** @type {T} */ ({ ...l, customers });
}

/** Whether an item is sold at a branch. */
export function soldAt(settings, service, id) {
  // A branch's own item is sold there and at every branch whose catalogue comes through it, however
  // many steps (branch services). It is sold there whatever the catalogue's list says (audit 26 Dec
  // 2026, B1); the server does the same.
  // The branches it was kept at when it was given away (soldAt) sell it too, with those below them.
  if (service?.ownerBranch)
    return cataloguePath(settings, id).some((b) => b === service.ownerBranch || service.soldAt?.includes(b));
  id = catalogueSource(settings, id);
  if (!sellsChosen(settings, id)) return true;
  return Array.isArray(service?.soldAt) && service.soldAt.includes(id);
}

/** The open branches that sell an item (not stores), in the order of Business Settings → Branches. */
export const sellingBranches = (settings, service) =>
  branchesOf(settings)
    .filter((b) => b.kind !== 'store' && !b.archived && soldAt(settings, service, b.id))
    .map((b) => b.id);

/**
 * What changing an item's owner does, before it is saved (Services → Owner; set_service_owner does the
 * same). Without picks, every branch that sells the item now keeps selling it.
 * * picks: the branches to save as selling it; those covered by the owner or by a branch above them are
 *   left out;
 * * before / after / starts / stops: the open branches that sell it;
 * * choices: every branch with on, and fixed when it can't be ticked here: 'owner' (the owner always
 *   sells it), 'all' (sells every shared item), or 'follows' with the branch it follows (from).
 * @param {any} settings
 * @param {any} service
 * @param {string | null} to
 * @param {string[]} [picks]
 */
export function ownerChange(settings, service, to, picks) {
  const open = branchesOf(settings).filter((b) => b.kind !== 'store' && !b.archived);
  const before = sellingBranches(settings, service);
  const above = (id) => cataloguePath(settings, id).slice(1);
  picks = (picks ?? before.filter((b) => !above(b).some((x) => before.includes(x) || x === to))).filter(
    (b) => b !== to,
  );
  const next = { ...service, ownerBranch: to, soldAt: picks };
  const after = sellingBranches(settings, next);
  const choices = open.map((b) => {
    const on = after.includes(b.id);
    if (b.id === to) return { id: b.id, name: b.name, on, fixed: 'owner', from: '' };
    if (!to && b.sells !== 'chosen') {
      const from = b.sells === 'inherit' ? catalogueSource(settings, b.id) : '';
      return { id: b.id, name: b.name, on, fixed: from ? 'follows' : 'all', from };
    }
    const from = to ? (above(b.id).find((x) => x === to || picks.includes(x)) ?? '') : '';
    return { id: b.id, name: b.name, on, fixed: from ? 'follows' : '', from };
  });
  return {
    picks,
    before,
    after,
    starts: after.filter((b) => !before.includes(b)),
    stops: before.filter((b) => !after.includes(b)),
    choices,
  };
}

/**
 * The business settings as a device in this branch sees them: a branch with its own type (retail,
 * print or both) shows the parts of the app for that type. Parts the business turned on or off stay
 * as set when the branch's type is the business's own.
 */
export function settingsForBranch(settings, id) {
  const typed = withBranchSettings(settings, id);
  const b = branchOf(settings, id);
  if (!b?.type || b.type === (settings?.businessType ?? 'both')) return typed;
  // Partner eligibility and price lists are business policies checked on the server.
  const features = Object.fromEntries(
    ['Partners', 'Price lists', 'Partner stock required']
      .filter((k) => typeof settings.features?.[k] === 'boolean')
      .map((k) => [k, settings.features[k]]),
  );
  return { ...typed, businessType: b.type, features };
}

/** Overrides are stored by settings tab. Identity, including Main's trading name,
 * is independent of the organisation account. Payment methods stay business-wide. */
export const BRANCH_SETTING_GROUPS = {
  profile: [
    'businessName',
    'address',
    'phones',
    'email',
    'website',
    'socials',
    'logo',
    'logoVariants',
    'logoUsage',
  ],
  appearance: ['primary', 'accent', 'theme', 'backgrounds', 'tiles'],
  receipts: ['receipt', 'receiptPage', 'documents'],
  workflow: ['options'],
  jobs: ['jobs', 'drawers', 'production', 'discounts'],
  words: ['terms'],
  messages: ['messages'],
  periods: ['periods'],
  pricing: ['pricing'],
  corrections: ['corrections'],
  security: ['security'],
};
/** The group a business setting key belongs to (null: always the whole business's). */
export const branchSettingGroup = (key) =>
  Object.entries(BRANCH_SETTING_GROUPS).find(([, keys]) => keys.includes(key))?.[0] ?? null;

/** A branch's own value for one setting key: what it keeps in its group. */
function ownValue(own, key) {
  if (key === 'options') return own?.workflow?.options;
  const group = branchSettingGroup(key);
  return group ? own?.[group]?.[key] : undefined;
}

/** Resolve only saved keys so a local change never freezes unrelated settings. */
export function withBranchSettings(settings, id) {
  if (!id || !settings?.branchSettings) return settings;
  let out = settings;
  for (const location of settingsChain(branchesOf(settings), id)) {
    const own = settings.branchSettings[location];
    if (!own) continue;
    if (out === settings) out = { ...settings };
    for (const keys of Object.values(BRANCH_SETTING_GROUPS)) {
      for (const key of keys) {
        const value = ownValue(own, key);
        if (value == null) continue;
        if (key === 'options') out.options = { ...value, paymentMethods: settings.options?.paymentMethods };
        else if (key === 'pricing') out.pricing = { ...out.pricing, ...value };
        else out[key] = value;
      }
    }
  }
  return out;
}

/** New branch pricing policies inherit the catalogue and its size limit. Leave old
 * full copies alone until the manager explicitly returns them to inheritance. */
export function pricingOverride(previous, before, next) {
  const own = { ...previous };
  for (const key of [
    'enabled',
    'customRank',
    'auditRanks',
    'costEditRanks',
    'priceEditRanks',
    'profitRanks',
  ]) {
    if (JSON.stringify(before[key]) !== JSON.stringify(next[key])) own[key] = next[key];
  }
  return own;
}

/** Whether a branch keeps its own settings for a group. */
export const ownsGroup = (settings, id, group) => !!settings?.branchSettings?.[id]?.[group];

/**
 * branchSettings after a branch saves its own values for some keys (from the effective draft), or
 * (values null) goes back to the whole business's for that group.
 */
export function setBranchSettings(settings, id, group, values) {
  const all = { ...(settings?.branchSettings ?? {}) };
  const own = { ...(all[id] ?? {}) };
  if (values === null) delete own[group];
  else own[group] = { ...(own[group] ?? {}), ...values };
  if (Object.keys(own).length) all[id] = own;
  else delete all[id];
  return all;
}

/** Shape check for settings.branchSettings (each group's values are checked by the business's validators). */
export function validateBranchSettingsShape(input, branches) {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid branch settings.');
  const ids = new Set((branches ?? []).map((b) => b.id));
  const out = {};
  for (const [id, own] of Object.entries(input)) {
    if (!ids.has(id) || !own || typeof own !== 'object') continue;
    const kept = {};
    for (const [group, keys] of Object.entries(BRANCH_SETTING_GROUPS)) {
      const values = own[group];
      if (!values || typeof values !== 'object') continue;
      const picked = Object.fromEntries(
        keys.filter((k) => values[k] !== undefined).map((k) => [k, values[k]]),
      );
      if (Object.keys(picked).length) kept[group] = picked;
    }
    if (Object.keys(kept).length) out[id] = kept;
  }
  return out;
}

/**
 * Minimum stock per location (branch or store), set there: { [locationId]: { [materialId]: number } }.
 * The main branch uses each material's own minimum; a location without its own uses that too.
 */
export function validateStockMinimums(input) {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid minimum stock levels.');
  const out = {};
  for (const [location, list] of Object.entries(input)) {
    if (!/^b-[a-z0-9]{6,20}$/.test(location) || !list || typeof list !== 'object' || Array.isArray(list))
      continue;
    const kept = {};
    for (const [material, value] of Object.entries(list))
      if (/^[0-9a-f-]{36}$/i.test(material) && Number.isFinite(value) && value >= 0 && value <= 1e12)
        kept[material] = value;
    if (Object.keys(kept).length) out[location] = kept;
  }
  return out;
}

/** A material's minimum stock at a location (its own, else the material's). */
export function minimumAt(settings, material, location) {
  const base = material.minimumStock ?? 0;
  if (!location || location === MAIN) return base;
  const own = settings?.stockMinimums?.[location]?.[material.id];
  return Number.isFinite(own) ? own : base;
}

/** The minimum that applies on this device: the location's own (minimumHere), else the material's. */
export const minimumHere = (material) => material?.minimumHere ?? material?.minimumStock ?? 0;

/**
 * The records as a branch or store sees them: materials with a minimum set there carry it as
 * minimumHere (minimumStock stays the material's own, which editing changes).
 * @template T
 * @param {T} ledger
 * @returns {T}
 */
export function withLocationMinimums(ledger, settings, id) {
  const own = settings?.stockMinimums?.[id];
  if (!id || id === MAIN || !own || !Object.keys(own).length) return ledger;
  const l = /** @type {any} */ (ledger);
  return /** @type {T} */ ({
    ...l,
    materials: (l.materials ?? []).map((m) =>
      Number.isFinite(own[m.id]) ? { ...m, minimumHere: own[m.id] } : m,
    ),
  });
}

/** Materials used by the items a branch sells (fixed material, choices and production materials). */
export function materialsUsed(services) {
  const used = new Set();
  for (const s of services ?? []) {
    if (s.materialId) used.add(s.materialId);
    for (const id of s.materialOptions ?? []) used.add(id);
    const production = s.production ?? {};
    for (const list of Object.values(production))
      if (Array.isArray(list)) for (const line of list) if (line?.materialId) used.add(line.materialId);
  }
  return used;
}

/**
 * The records as a branch that sells chosen items sees them: other items are put aside (marked
 * archived and notSoldHere, so old sales still show their names but they cannot be sold), and
 * materials none of its items use are marked hiddenHere unless the branch holds some.
 * @template T
 * @param {T} ledger
 * @returns {T}
 */
export function chosenItemsLedger(ledger, settings, id) {
  const here = id || MAIN;
  const l = /** @type {any} */ (ledger);
  const owned = (l.services ?? []).some((s) => s.ownerBranch);
  id = catalogueSource(settings, id);
  if (!sellsChosen(settings, id) && !owned) return ledger;
  if (!sellsChosen(settings, id)) {
    // Every item is sold here except other branches' own items.
    const services = (l.services ?? []).map((s) =>
      soldAt(settings, s, here) ? s : { ...s, archived: true, notSoldHere: true },
    );
    return /** @type {T} */ ({ ...l, services });
  }
  const services = (l.services ?? []).map((s) =>
    soldAt(settings, s, here) ? s : { ...s, archived: true, notSoldHere: true },
  );
  const used = materialsUsed(services.filter((s) => !s.notSoldHere));
  const materials = (l.materials ?? []).map((m) =>
    used.has(m.id) || Number(m.available ?? 0) !== 0 ? m : { ...m, hiddenHere: true },
  );
  return /** @type {T} */ ({ ...l, services, materials });
}

/**
 * An item with the business's own prices: devices in a branch with its own prices receive items
 * priced for the branch, with the business values under base (used when editing the item).
 * @template T
 * @param {T} service
 * @returns {T}
 */
export function baseService(service) {
  const base = /** @type {any} */ (service)?.base;
  if (!base) return service;
  const { base: _b, branchPriced: _p, ...rest } = /** @type {any} */ (service);
  return { ...rest, ...base };
}

// ---- Records by branch (stage 1b) ----
// The branch this device works in, for working out balances and showing records. Records the
// server sends carry branchId (none = the main branch); records made on this device are tagged
// with this branch as they are recorded.
let localBranch = MAIN;
let localChosen = false;
let localOwns = true;
let localMany = false;
/**
 * The device's branch; chosen = it sells only the items chosen for it (new items are sold there);
 * owns = items made here belong to the branch (everyone below General Manager; the server does the same);
 * many = the business has branches, so sales record who owned the item.
 */
export function setLocalBranch(id, chosen = false, owns = true, many = false) {
  localBranch = id || MAIN;
  localChosen = !!chosen;
  localOwns = !!owns;
  localMany = !!many;
}
export const localBranchId = () => localBranch;

/**
 * Why this person can't change an item here (empty when they can): a shared item is changed from the
 * main branch or by the General Manager, a branch's own item at that branch (plans/branch-services.md).
 */
export function serviceEditBlock(settings, service, here, rank = 0) {
  if (!service || rank >= 4 || !hasBranches(settings)) return '';
  const owner = service.ownerBranch || MAIN;
  if (owner === (here || MAIN)) return '';
  const whose = service.ownerBranch ? (branchOf(settings, owner)?.name ?? 'another branch') : 'the business';
  return `${service.description} belongs to ${whose}. Set this branch's price, or duplicate it to make your own.`;
}
/**
 * Why a set of changes can't be saved here (empty when it can): every change to an existing item must
 * come from someone allowed to change it. Checked before anything joins the offline queue, whatever
 * screen it came from; the server checks again (assert_service_editor).
 */
export function serviceChangesBlock(settings, services, events, here, rank = 0) {
  for (const e of events ?? []) {
    if (!e?.kind?.startsWith('service.') || e.kind === 'service.created') continue;
    const why = serviceEditBlock(
      settings,
      (services ?? []).find((s) => s.id === e.data?.id),
      here,
      rank,
    );
    if (why) return why;
  }
  return '';
}
/** Whether a record belongs to the branch (this device's by default). */
export const inBranch = (record, id = localBranch) => (record?.branchId ?? MAIN) === id;
/**
 * The owner's view of every branch together: a ledger marked branchScope 'all' counts each
 * customer's accounts in all branches (see checkout.mjs walletBalance and accountToken).
 * @template T
 * @param {T} ledger
 * @returns {T}
 */
export function allBranchesLedger(ledger) {
  const out = { ...ledger, branchScope: 'all' };
  if (!ledger.locationStock?.length || !ledger.materials || ledger.branchScope === 'all') return out;
  // The active location already includes unsent movements. Count only other
  // locations from the server snapshot, including stores.
  const elsewhere = new Map();
  for (const row of ledger.locationStock) {
    if (row.location === localBranch) continue;
    elsewhere.set(row.materialId, (elsewhere.get(row.materialId) ?? 0) + row.available);
  }
  out.materials = ledger.materials.map((m) => ({
    ...m,
    available: m.available + (elsewhere.get(m.id) ?? 0),
  }));
  return out;
}
/**
 * Whether a record counts in this view of the records: every branch's ('all'), the branch the view
 * was made for (branchLedger), or else this device's branch.
 */
export const counts = (ledger, record) =>
  ledger?.branchScope === 'all' ||
  inBranch(record, typeof ledger?.branchScope === 'string' ? ledger.branchScope : localBranch);
/** The parts of the records that belong to one branch. */
export const BRANCH_KEYS = [
  'jobs',
  'payments',
  'checkouts',
  'expenses',
  'drawerClosings',
  'saleAdjustments',
  'quotations',
  'reminders',
  'materialWaste',
  'materialHistory',
];
/**
 * The records of one branch: everything shared (customers, services, stock…) and only that
 * branch's sales, jobs, payments and the rest.
 * @template T
 * @param {T} ledger
 * @returns {T}
 */
export function branchLedger(ledger, id = localBranch) {
  // Wallets and accounts in this view count the branch it is for, not this device's.
  const out = { ...ledger, branchScope: id };
  for (const key of BRANCH_KEYS)
    if (Array.isArray(ledger?.[key])) out[key] = ledger[key].filter((r) => inBranch(r, id));
  // Job-linked records may arrive without branch tags in older downloads.
  const jobs = new Set((out.jobs ?? []).map((j) => j.id));
  for (const key of ['jobAssignments', 'workRecords', 'workCorrections']) {
    if (Array.isArray(ledger[key]))
      out[key] = ledger[key].filter((r) => (r.branchId ? r.branchId === id : jobs.has(r.jobId)));
  }
  for (const key of ['stockValues', 'lateCosts']) {
    if (Array.isArray(ledger[key])) out[key] = ledger[key].filter((r) => r.location === id);
  }
  if (ledger.stockCounts)
    out.stockCounts = ledger.stockCounts.filter((r) => (r.branch ?? r.branchId ?? MAIN) === id);
  if (ledger.teamPayouts) {
    const expenses = new Map((ledger.expenses ?? []).map((e) => [e.id, e.branchId ?? MAIN]));
    const origin = (p) => p.branchId ?? expenses.get(p.expenseId);
    out.teamPayouts = ledger.teamPayouts.filter((p) => origin(p) === id);
    out.unassignedPayouts = ledger.teamPayouts.filter((p) => !origin(p));
  }
  // Money accounts: the branch's own and the shared ones. Account entries (transfers,
  // reconciliations, assignments) show when they touch one of the branch's own accounts.
  if (Array.isArray(ledger?.moneyAccounts)) {
    const branchOf = (a) => a?.branch || MAIN;
    out.moneyAccounts = ledger.moneyAccounts.filter((a) => branchOf(a) === '*' || branchOf(a) === id);
    const own = new Set(out.moneyAccounts.filter((a) => branchOf(a) === id).map((a) => a.id));
    if (Array.isArray(ledger.accountEntries))
      out.accountEntries = ledger.accountEntries.filter(
        (e) => own.has(e.accountId) || own.has(e.toAccountId),
      );
    // Money moved to or from another branch: that account's name and branch, so the entry can say
    // where the money went (it is not one of this branch's accounts to use).
    const kept = new Set(out.moneyAccounts.map((a) => a.id));
    const others = new Set(
      (out.accountEntries ?? [])
        .flatMap((e) => [e.accountId, e.toAccountId])
        .filter((x) => x && !kept.has(x)),
    );
    out.otherBranchAccounts = ledger.moneyAccounts
      .filter((a) => others.has(a.id))
      .map((a) => ({ id: a.id, name: a.name, branch: branchOf(a) }));
  }
  // AUD-30: another location's view counts that location's stock (the server sends every location
  // this person may see). This device's own location keeps its stock, with work not yet sent.
  if (id !== localBranch && Array.isArray(ledger?.locationStock) && Array.isArray(ledger?.materials)) {
    const here = new Map(
      ledger.locationStock.filter((s) => s.location === id).map((s) => [s.materialId, s.available]),
    );
    if (here.size || id !== MAIN)
      out.materials = ledger.materials.map((m) => ({
        ...m,
        available: here.get(m.id) ?? (id === MAIN ? m.available : 0),
      }));
  }
  // An expense's change history goes with the expense.
  if (Array.isArray(ledger?.expenseHistory) && Array.isArray(out.expenses)) {
    const kept = new Set(out.expenses.map((e) => e.id));
    out.expenseHistory = ledger.expenseHistory.filter((h) => kept.has(h.expenseId));
  }
  return out;
}
/**
 * Mark each new sale (or one corrected to another item) with who owns its item now, for reports. The
 * server marks it again from its own record of owners at the time of the sale.
 */
function tagItemOwners(before, after) {
  if (!localMany || !Array.isArray(after?.jobs) || before?.jobs === after.jobs) return after;
  const known = new Map((before?.jobs ?? []).map((j) => [j.id, j]));
  const changed = (j) => j.serviceId && known.get(j.id)?.serviceId !== j.serviceId;
  if (!after.jobs.some(changed)) return after;
  const owner = new Map((after.services ?? []).map((s) => [s.id, s.ownerBranch || MAIN]));
  return {
    ...after,
    jobs: after.jobs.map((j) => (changed(j) ? { ...j, itemOwner: owner.get(j.serviceId) ?? MAIN } : j)),
  };
}
/** Tag records an operation just added with this device's branch (the main branch needs no tag). */
export function tagNewRecords(before, after, id = localBranch) {
  if (before === after) return after;
  after = tagItemOwners(before, after);
  if (
    id === MAIN &&
    before.teamPayouts === after.teamPayouts &&
    !(localChosen && before.services !== after.services)
  )
    return after;
  let out = after;
  // A customer added here belongs to this branch (where they were added; the server does the same).
  if (id !== MAIN && Array.isArray(after?.customers)) {
    const known = new Set((before?.customers ?? []).map((c) => c.id));
    if (after.customers.some((c) => !known.has(c.id) && !c.branchId)) {
      out = { ...out };
      out.customers = after.customers.map((c) =>
        known.has(c.id) || c.branchId ? c : { ...c, branchId: id },
      );
    }
  }
  // An item added at a branch (not main) by someone below General Manager belongs to it.
  if (localOwns && id !== MAIN && id === localBranch && Array.isArray(after?.services)) {
    const known = new Set((before?.services ?? []).map((s) => s.id));
    if (after.services.some((s) => !known.has(s.id) && !s.ownerBranch)) {
      if (out === after) out = { ...after };
      out.services = after.services.map((s) =>
        known.has(s.id) || s.ownerBranch ? s : { ...s, ownerBranch: id },
      );
    }
  }
  // An item added at a branch that sells chosen items is sold there (the server does the same).
  if (localChosen && id === localBranch && Array.isArray(out?.services)) {
    const known = new Set((before?.services ?? []).map((s) => s.id));
    const base = out.services;
    // (Unless the General Manager or Developer chose where it is sold: then soldAt is set.)
    if (base.some((s) => !known.has(s.id) && !s.soldAt)) {
      if (out === after) out = { ...after };
      out.services = base.map((s) => (known.has(s.id) || s.soldAt ? s : { ...s, soldAt: [id] }));
    }
  }
  for (const key of id === MAIN ? ['teamPayouts'] : [...BRANCH_KEYS, 'teamPayouts']) {
    const old = before?.[key] ?? [];
    const now = after?.[key];
    if (!Array.isArray(now) || now.length <= old.length) continue;
    const known = new Set(old.map((r) => r.id));
    if (out === after) out = { ...after };
    out[key] = now.map((r) => (known.has(r.id) || r.branchId ? r : { ...r, branchId: id }));
  }
  return out;
}

/** Keep the signed-in identity intact for offline recovery and branch changes. */
export function branchMember(member, branch) {
  const level = branch?.staffRoles?.[member?.userId];
  if (
    !member ||
    member.accessLevel <= 0 ||
    member.rank >= 4 ||
    ![1, 2].includes(level) ||
    level >= member.rank
  )
    return member;
  return {
    ...member,
    rank: level,
    accessLevel: Math.min(member.accessLevel, level),
    role: level === 1 ? 'cashier' : 'admin',
  };
}

/** The nearest explicit template list owns the catalogue. Policy-only overrides still inherit. */
export function templateOwner(settings, id) {
  const chain = settingsChain(branchesOf(settings), id);
  return chain
    .reverse()
    .find((k) => Array.isArray(settings.branchSettings?.[k]?.pricing?.pricing?.templates));
}

export function localTemplates(settings, id, templates) {
  const previous = settings.branchSettings?.[id]?.pricing?.pricing ?? {};
  const pricing = { ...previous, templates: structuredClone(templates) };
  return { ...settings, branchSettings: setBranchSettings(settings, id, 'pricing', { pricing }) };
}

/** Only the template list is editable here. Never copy trading details or pricing permissions upstream. */
export function saveTemplateList(settings, id, templates) {
  const owner = templateOwner(settings, id);
  if (!owner) return { ...settings, pricing: { ...settings.pricing, templates } };
  if (owner !== id) throw Error('Edit templates at the source branch or make an independent copy first.');
  return localTemplates(settings, id, templates);
}

// ---- Reports by whose items (plans/branch-services.md) ----
export const SHARED_ITEMS = '__shared';
export const NOT_RECORDED = '__unknown';
// Items can belong to a branch since this moment (migration 20261225080000). Every item sold before it
// was the business's.
const OWNERS_SINCE = Date.parse('2026-12-25T19:00:00Z');
/**
 * Who owned a job's item when it was sold: a branch, 'main' for the business (a shared item, or no item
 * at all), or '' when it was not recorded and can't be proved. It never depends on who owns it now.
 * @param {any} job
 * @returns {string}
 */
export function itemOwnerAtSale(job) {
  if (job.itemOwner) return job.itemOwner;
  return !job.serviceId || Date.parse(job.createdAt) < OWNERS_SINCE ? MAIN : '';
}
const ownerGroup = (job) => {
  const owner = itemOwnerAtSale(job);
  return owner === MAIN ? SHARED_ITEMS : owner || NOT_RECORDED;
};
/** The groups to choose from: none while every sale and item is shared. */
export function itemOwnerPicks(ledger) {
  const l = /** @type {any} */ (ledger);
  const sold = new Set((l.jobs ?? []).map(ownerGroup));
  const branches = new Set((l.services ?? []).map((s) => s.ownerBranch).filter(Boolean));
  for (const g of sold) if (g !== SHARED_ITEMS && g !== NOT_RECORDED) branches.add(g);
  if (!branches.size) return [];
  return [SHARED_ITEMS, ...branches, ...(sold.has(NOT_RECORDED) ? [NOT_RECORDED] : [])];
}
/**
 * Only the jobs for shared items (SHARED_ITEMS), one branch's own items, or those whose owner was not
 * recorded ('' = every job), by who owned the item when it was sold.
 * @template T
 * @param {T} ledger
 * @param {string} pick
 * @returns {T}
 */
export function byItemOwner(ledger, pick) {
  if (!pick) return ledger;
  const l = /** @type {any} */ (ledger);
  const jobs = (l.jobs ?? []).filter((j) => ownerGroup(j) === pick);
  // allJobs: shared expenses are split across every order before filtering (profit.mjs).
  return /** @type {T} */ ({ ...l, allJobs: l.allJobs ?? l.jobs, jobs });
}
/** The words for a report filtered by whose items. */
export const itemOwnerNote = (pick, names = {}) =>
  pick === SHARED_ITEMS
    ? 'Only items the business shared when they were sold.'
    : pick === NOT_RECORDED
      ? "Only sales whose item's owner was not recorded."
      : `Only items that were ${names[pick] ?? 'one branch'}'s own when they were sold.`;
