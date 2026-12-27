// Clearing the offline copy of someone who has signed out of this device (owner's decision, 27 Dec 2026).
// On a shared device it goes as soon as it is safe; on someone's own device their copy may be kept for a
// while (My Account → This device). Safe means nothing on the device exists only there: see
// onlyOnDevice. When anything can't be read or isn't recognised, the copy is kept.

/** Sync details a stored copy may hold that the server can always give again. Anything else is kept. */
const REPLACEABLE = new Set([
  'cacheBranch',
  'lastSynced',
  'syncCursor',
  'fullSyncAt',
  'lastVerifiedAt',
  'storageRecovered',
  'syncAcceptedAt',
]);
const REASONS = {
  syncConflicts: 'review',
  syncRefusals: 'refused',
  teamRefused: 'refused',
};
const empty = (value) =>
  value === null ||
  value === undefined ||
  value === false ||
  (typeof value === 'object' && Object.keys(value).length === 0);

const SCOPE = /^[0-9a-f-]{36}:[0-9a-f-]{36}$/i;
/** Whose copy a scope is. */
export const personOf = (scope) => scope.slice(0, 36);
export const shopOf = (scope) => scope.slice(37);

/** The localStorage records that belong to one person's copy and are cleared with it. */
const PRIVATE_KEYS = [
  (s) => `printshopledger:branding:v1:${s}`,
  (s) => `printshopledger:subscription:v1:${s}`,
  (s) => `printshopledger:history-check:v2:${s}`,
];
const PRIVATE_PREFIXES = [(s) => `printshopledger:page-limit:v1:${s}:`, (s) => `psl:item-filters:v2:${s}`];
const backupKey = (s) => `printshopledger-unsynced:${s}`;
const heldKey = (s) => `psl-held-sales:${s}`;
export const signedOutKey = (s) => `psl-signed-out:${s}`;

/** Every person's copy on this device, from the database's and localStorage's keys. */
export function scopesOnDevice(databaseKeys, storageKeys) {
  const found = new Set();
  const add = (scope) => SCOPE.test(scope) && found.add(scope);
  for (const key of databaseKeys) {
    if (key.startsWith('download-v1:')) {
      try {
        add(JSON.parse(key.slice(12, key.indexOf(']') + 1))[0]);
      } catch {}
    } else add(key.split('|')[0]);
  }
  for (const key of storageKeys)
    for (const start of ['printshopledger-unsynced:', 'psl-held-sales:', 'printshopledger:branding:v1:'])
      if (key.startsWith(start)) add(key.slice(start.length));
  return [...found];
}

/** @param {(key: string) => string | null} read @param {string} key */
function listIn(read, key) {
  const text = read(key);
  if (text === null) return [];
  const value = JSON.parse(text);
  if (!Array.isArray(value)) throw Error('Not a list');
  return value;
}

/**
 * What exists only on this device in a copy: [] when it may be cleared.
 * @param {{ outbox?: any, meta?: any, old?: any, pieces?: number }} records the outbox, the details
 *   record, the old single record (before the copy was kept in pieces), and how many other records
 * @param {(key: string) => string | null} read localStorage
 * @returns {('unsent' | 'review' | 'refused' | 'held' | 'unknown')[]}
 */
export function onlyOnDevice({ outbox, meta, old, pieces = 0 }, scope, read) {
  const why = new Set();
  try {
    if (outbox !== undefined && !Array.isArray(outbox)) why.add('unknown');
    if (outbox?.length) why.add('unsent');
    // Records without their outbox or details: what was waiting can't be known.
    if ((pieces > 0 || meta) && (outbox === undefined || !meta)) why.add('unknown');
    if (old !== undefined && !Array.isArray(old?.pending)) why.add('unknown');
    if (old?.pending?.length) why.add('unsent');
    const { ledger: _l, pending: _p, ...oldDetails } = old ?? {};
    for (const details of [meta?.details ?? {}, oldDetails])
      for (const [key, value] of Object.entries(details))
        if (!REPLACEABLE.has(key) && !empty(value)) why.add(REASONS[key] ?? 'unknown');
    if (listIn(read, backupKey(scope)).length) why.add('unsent');
    if (listIn(read, heldKey(scope)).length) why.add('held');
  } catch {
    why.add('unknown');
  }
  return /** @type {any} */ ([...why]);
}

/** How long someone's own device may keep their copy after they sign out. */
export const KEEP_AFTER = [
  ['shared', 'Clear it straight away (shared device)'],
  ['1', 'Keep it for 1 day'],
  ['7', 'Keep it for 7 days'],
  ['30', 'Keep it for 30 days'],
  ['always', 'Keep it until I clear it'],
];
const ownKey = (person) => `psl-own-device:${person}`;
/**
 * The choice made on this device by this person, for their own copy only.
 * @returns {string}
 */
export function keepAfter(person, storage = globalThis.localStorage) {
  try {
    const value = storage?.getItem(ownKey(person)) ?? '';
    return KEEP_AFTER.some(([v]) => v === value) ? value : 'shared';
  } catch {
    return 'shared';
  }
}
export function setKeepAfter(person, value, storage = globalThis.localStorage) {
  if (!KEEP_AFTER.some(([v]) => v === value)) throw Error('Choose how long to keep it.');
  if (value === 'shared') storage.removeItem(ownKey(person));
  else storage.setItem(ownKey(person), value);
}

/**
 * Whether a copy's time is up (whether it is safe to clear is a separate question).
 * * The person using the app now, and people this device remembers for a PIN switch, are not signed out.
 * * Someone who signed out: at once, or after the time they chose for their own device.
 * * Someone who was only locked out (no PIN): when another person signs in.
 */
export function copyIsDue({ scope, current, remembered, signedOutAt, keep, now = Date.now() }) {
  const person = personOf(scope);
  if (person === current || remembered.includes(scope)) return false;
  if (!signedOutAt && !current) return false;
  if (keep === 'shared') return true;
  if (keep === 'always') return false;
  // On their own device the time runs from when they signed out; until that is known, it is kept.
  return !!signedOutAt && now - Date.parse(signedOutAt) >= Number(keep) * 86400000;
}

/**
 * Clear every copy whose time is up and that is safe to clear.
 * @param {{
 *   scopes: () => Promise<string[]>,
 *   remembered: (shopId: string) => Promise<string[]>,
 *   clear: (scope: string, mayClear: (records: any) => boolean) => Promise<boolean>,
 *   alone: <T>(scope: string, work: () => Promise<T>) => Promise<T | null>,
 *   storage: Storage,
 *   current: string,
 *   now?: number,
 * }} io clear: reads the records and deletes everything of the scope in one step, or nothing;
 *   alone: runs the work only when no open window is using that copy (null otherwise)
 * @returns {Promise<{ cleared: string[], kept: { scope: string, why: string[] }[] }>}
 */
export async function clearSignedOut({ scopes, remembered, clear, alone, storage, current, now }) {
  const cleared = [],
    kept = [];
  const people = new Map();
  for (const scope of await scopes()) {
    const shop = shopOf(scope);
    if (!people.has(shop))
      people.set(
        shop,
        (await remembered(shop)).map((id) => `${id}:${shop}`),
      );
    const due = copyIsDue({
      scope,
      current,
      remembered: people.get(shop),
      signedOutAt: storage.getItem(signedOutKey(scope)),
      keep: keepAfter(personOf(scope), storage),
      now,
    });
    if (!due) continue;
    let why = ['open'];
    const done = await alone(scope, () =>
      clear(scope, (records) => {
        why = onlyOnDevice(records, scope, (key) => storage.getItem(key));
        return !why.length;
      }),
    ).catch(() => {
      why = ['unknown'];
      return false;
    });
    if (!done) {
      kept.push({ scope, why });
      continue;
    }
    for (const key of [
      // (The note that they signed out stays: a late write from this window is cleared next time.)
      ...PRIVATE_KEYS.map((name) => name(scope)),
      backupKey(scope),
      heldKey(scope),
    ])
      storage.removeItem(key);
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key && PRIVATE_PREFIXES.some((start) => key.startsWith(start(scope)))) storage.removeItem(key);
    }
    cleared.push(scope);
  }
  return { cleared, kept };
}

/** In words, why a copy stays. */
export const keptBecause = {
  unsent: 'work not sent yet',
  review: 'work waiting for review',
  refused: 'work the server refused',
  held: 'held sales',
  open: 'it is open in another window',
  unknown: 'some of it could not be checked',
};
