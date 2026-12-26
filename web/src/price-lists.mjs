// Price lists (plans/wholesale-prices.md): named lists such as Wholesale beside the usual (retail)
// prices. Business Settings → Features → Price lists turns them on; Jobs & payments → Price lists
// names them and sets who may switch a sale's list and what a quantity below a list's minimum does.
// * An item has a price per list (listPrices: { list: { price, tiers?, packs?, min? } }); with none
//   it sells at its retail price. Quantity ranges and packs work inside a list as they do in retail.
// * A customer can have a list (priceList, '' = retail); a sale for them starts on it. Staff below
//   the rank set (Admins and above) can't change a sale's list away from the customer's own.
// * A pricing template can have its own profit rate per list (pricing.listRates).
// The server checks all of it the same way (private.check_price_list, list_service, list_template).
import { featureOn } from './business-type.mjs';
import { validPackPrices } from './pack-prices.mjs';
import { validPriceTiers } from './price-tiers.mjs';

export const PRICE_LISTS = 'Price lists';
export const BELOW_MINIMUM = /** @type {const} */ ([
  ['retail', 'Sell at the retail price, with a note'],
  ['block', "Don't allow it"],
]);
const MAX_LISTS = 10;

export const priceListDefaults = () => ({
  lists: [{ id: 'wholesale', name: 'Wholesale', archived: false }],
  /** The lowest rank that may switch a sale's list or set a customer's list (2 = Admin). */
  switchRank: 2,
  /** Below a list's minimum quantity: 'retail' (retail price, with a note) or 'block'. */
  belowMinimum: /** @type {'retail' | 'block'} */ ('retail'),
});

/** A list id from its name: lower case letters, digits and dashes, unique among the others. */
export function listIdFor(name, taken = []) {
  const base =
    String(name ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'list';
  let id = base,
    n = 2;
  while (taken.includes(id)) id = `${base}-${n++}`;
  return id;
}

/** Checked price list settings. Throws on anything the server would refuse to price from. */
export function validPriceLists(input) {
  const value = input ?? priceListDefaults();
  if (!value || typeof value !== 'object' || !Array.isArray(value.lists)) throw Error('Invalid price lists.');
  if (value.lists.length > MAX_LISTS) throw Error(`Keep to ${MAX_LISTS} price lists.`);
  const ids = new Set(),
    names = new Set();
  const lists = value.lists.map((l) => {
    const id = String(l?.id ?? ''),
      name = String(l?.name ?? '').trim();
    if (!/^[a-z0-9][a-z0-9-]{0,29}$/.test(id) || ids.has(id)) throw Error('Invalid price list.');
    if (!name || name.length > 30 || /[\x00-\x1f\x7f]/.test(name))
      throw Error('Give each price list a name of up to 30 characters.');
    if (name.toLowerCase() === 'retail') throw Error('"Retail" is the usual prices. Choose another name.');
    if (names.has(name.toLowerCase())) throw Error(`There are two price lists called ${name}.`);
    ids.add(id);
    names.add(name.toLowerCase());
    return { id, name, archived: !!l.archived };
  });
  const switchRank = Number(value.switchRank ?? 2);
  if (!Number.isInteger(switchRank) || switchRank < 1 || switchRank > 5)
    throw Error('Choose who may change the price list.');
  const belowMinimum = value.belowMinimum ?? 'retail';
  if (!BELOW_MINIMUM.some(([k]) => k === belowMinimum)) throw Error('Choose what happens below a minimum.');
  return { lists, switchRank, belowMinimum };
}

let config = { on: false, level: 0, ...priceListDefaults() };

/** Set by the app from the business's settings and the signed-in person's rank. */
export function setPriceLists(settings, accessLevel = 0) {
  let lists = priceListDefaults();
  try {
    lists = validPriceLists(settings?.priceLists);
  } catch {
    // Settings saved by an older app: the defaults.
  }
  config = { on: featureOn(settings, PRICE_LISTS), level: Number(accessLevel) || 0, ...lists };
}
/** Whether price lists are on for this business. */
export const priceListsOn = () => config.on;
/** The lists a sale can use (none when price lists are off). */
export const activeLists = () => (config.on ? config.lists.filter((l) => !l.archived) : []);
/** A list's name ('Retail' for the usual prices). */
export const listName = (id) => (id ? (config.lists.find((l) => l.id === id)?.name ?? id) : 'Retail');
/** Whether this rank (the signed-in person's when left out) may switch a sale's list or set a customer's. */
export const maySwitchList = (accessLevel = config.level) => Number(accessLevel ?? 0) >= config.switchRank;
export const belowMinimumRule = () => config.belowMinimum;

/** The list a customer buys on ('' = retail, also when their list is no longer in use). */
export function customerList(customer) {
  const id = customer?.priceList ?? '';
  return id && activeLists().some((l) => l.id === id) ? id : '';
}

/** An item's price on a list, or null when it has none there (it sells at retail). */
export function listEntry(service, list) {
  const e = list ? service?.listPrices?.[list] : null;
  return e && Number.isSafeInteger(e.price) ? e : null;
}

/**
 * The item as priced on a list for this quantity: the list's price, ranges and packs. Below the
 * list's minimum the retail item, with below set to the minimum (or refused when the business says so).
 * @template T
 * @param {T} service
 * @param {string | undefined} list
 * @param {number} quantity
 * @returns {{ service: T, below: number }}
 */
export function listedService(service, list, quantity) {
  const s = /** @type {any} */ (service);
  // A partner's item keeps its fixed price (partners come before lists).
  if (!s || !list || s.customPrice || s.production?.partnerOf) return { service, below: 0 };
  if (!activeLists().some((l) => l.id === list)) throw Error('That price list is no longer available.');
  const e = listEntry(s, list);
  if (!e) return { service, below: 0 };
  const min = Number(e.min ?? 0);
  if (Number(quantity) < min) {
    if (config.belowMinimum === 'block')
      throw Error(`The ${listName(list)} price for ${s.description} starts at ${min}.`);
    return { service, below: min };
  }
  return {
    service: /** @type {T} */ ({
      ...s,
      price: e.price,
      priceTiers: e.tiers ?? [],
      packPrices: e.packs ?? [],
    }),
    below: 0,
  };
}

/** The note on a line below its list's minimum ('' when none). */
export const belowListNote = (list, min) =>
  min ? `${listName(list)} price from ${min}; retail price for now.` : '';

/** A pricing template as priced on a list: the list's profit rate and minimum rate, when it has one. */
export function listTemplate(template, list) {
  const r = list ? template?.pricing?.listRates?.[list] : null;
  if (!r) return template;
  return { ...template, pricing: { ...template.pricing, rate: r.rate, floor: r.floor } };
}

/** Checked list rates for a template ({ list: { rate, floor } }); empty rates are left out. */
export function validListRates(input, method) {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid list rates.');
  /** @type {Record<string, { rate: number, floor: number }>} */
  const out = {};
  for (const [list, r] of Object.entries(input)) {
    if (!/^[a-z0-9][a-z0-9-]{0,29}$/.test(list)) throw Error('Invalid list rates.');
    if (r === null || r === undefined || r.rate === '' || r.rate === undefined) continue;
    const rate = Number(r.rate),
      floor = r.floor === '' || r.floor === null || r.floor === undefined ? rate : Number(r.floor);
    const top = method === 'margin' ? 99.99 : 1000;
    if (!Number.isFinite(rate) || rate < 0 || rate > top)
      throw Error(`Enter the ${listName(list)} profit rate from 0 to ${top}%.`);
    if (!Number.isFinite(floor) || floor < 0 || floor > rate)
      throw Error(`The ${listName(list)} minimum rate must be from 0 to its profit rate.`);
    out[list] = { rate: Math.round(rate * 100) / 100, floor: Math.round(floor * 100) / 100 };
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Checked list prices for an item (kobo), as the server takes them: lists without a price are left
 * out. Throws on anything the server would refuse.
 */
export function cleanListPrices(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  /** @type {Record<string, { price: number, tiers?: any[], packs?: any[], min?: number }>} */
  const out = {};
  for (const [list, e] of Object.entries(input)) {
    if (!/^[a-z0-9][a-z0-9-]{0,29}$/.test(list)) throw Error('Invalid price list.');
    if (!e || e.price === null || e.price === undefined || e.price === '') continue;
    const price = Number(e.price);
    if (!Number.isSafeInteger(price) || price < 0 || price > 100000000000)
      throw Error(`Enter the ${listName(list)} price.`);
    const tiers = validPriceTiers(e.tiers),
      packs = validPackPrices(e.packs),
      min = Number(e.min ?? 0);
    if (!Number.isInteger(min) || min < 0 || min > 1000000)
      throw Error(`Enter the ${listName(list)} minimum as a whole number.`);
    out[list] = {
      price,
      ...(tiers.length ? { tiers } : {}),
      ...(packs.length ? { packs } : {}),
      ...(min ? { min } : {}),
    };
  }
  if (Object.keys(out).length > MAX_LISTS) throw Error(`Keep to ${MAX_LISTS} price lists.`);
  return out;
}

/** Whether a sale or quotation has any line on a list (receipts show a note). */
export const listsUsed = (lines) => [
  ...new Set((lines ?? []).map((l) => l?.priceList ?? l?.metadata?.priceList).filter(Boolean)),
];

/** Reports → Prices: '' every sale, RETAIL_ONLY sales at retail, else one list's sales. */
export const RETAIL_ONLY = '-';
/**
 * The records with only the jobs sold on a list (Reports: Summary and Profit filter by list).
 * @template T
 * @param {T} ledger
 * @param {string} pick
 * @returns {T}
 */
export function onPriceList(ledger, pick) {
  if (!pick) return ledger;
  const l = /** @type {any} */ (ledger);
  const want = pick === RETAIL_ONLY ? '' : pick;
  // allJobs: shared expenses are split across every order before filtering (profit.mjs).
  return /** @type {T} */ ({
    ...l,
    allJobs: l.allJobs ?? l.jobs,
    jobs: (l.jobs ?? []).filter((j) => (j.priceList ?? '') === want),
  });
}
/** The words for a report filtered by list ('' when not filtered). */
export const priceListFilterNote = (pick) =>
  !pick ? '' : `Sales at ${pick === RETAIL_ONLY ? 'retail' : listName(pick)} prices only.`;
