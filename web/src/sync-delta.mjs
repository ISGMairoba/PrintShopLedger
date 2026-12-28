// Delta sync: after one full download, a device asks only for what changed since its cursor
// (public.get_ledger_changes) and merges it into its copy. A full download still happens on the
// first sync, after a repair, whenever this device has unsent or held work (its copy then
// carries local changes on top of the business copy), and when
// someone presses Sync all (which clears fullSyncAt).
export const FULL_SYNC_EVERY = 24 * 60 * 60 * 1000;

// The last complete copy or verified repair starts the next daily interval.
export function verificationDue(state, now = Date.now()) {
  const at = Date.parse(state.lastVerifiedAt ?? state.fullSyncAt);
  return !needsFullSync(state, now) && (!Number.isFinite(at) || at > now || now - at >= FULL_SYNC_EVERY);
}
/** Whether the next download must be the whole business. */
export function needsFullSync(state, now = Date.now()) {
  return (
    !validCursor(state.syncCursor) ||
    !Number.isFinite(Date.parse(state.fullSyncAt)) ||
    Date.parse(state.fullSyncAt) > now ||
    state.pending.length > 0 ||
    Object.keys(state.syncConflicts ?? {}).length > 0 ||
    !!state.storageRecovered
  );
}

// Transaction IDs are decimal xid8 strings. Never round a checkpoint to a JS number.
const validCursor = (value) =>
  typeof value === 'string' && /^\d{1,20}$/.test(value) && BigInt(value) <= 18446744073709551615n;

/** A rejected response must leave both the saved checkpoint and the offline copy untouched. */
export function validateDownload(result, fullRequested, previousCursor = '') {
  if (
    !validCursor(result?.cursor) ||
    typeof result.full !== 'boolean' ||
    (fullRequested && !result.full) ||
    (!result.full && (!validCursor(previousCursor) || BigInt(result.cursor) < BigInt(previousCursor))) ||
    !['services', 'materials', 'customers', 'jobs', 'payments', 'checkouts'].every((key) =>
      Array.isArray(result.ledger?.[key]),
    )
  )
    throw Error('Incomplete sync response. Your saved copy is unchanged. Retry sync.');
}

// Re-read inside the IndexedDB transaction. A different tab can request a repair,
// change the history setting, or recover its storage while the request is in flight.
export function sameCheckpoint(before, current) {
  return [
    'syncCursor',
    'cacheBranch',
    'fullSyncAt',
    'lastVerifiedAt',
    'lastSynced',
    'storageRecovered',
  ].every((field) => before[field] === current[field]);
}

// These lists are unfiltered by cursor in valuation_for, get_ledger_changes and visible_ledger.
// An explicit empty list removes stale entries. An omitted list carries no update.
const snapshots = new Set(['stockValues', 'lateCosts', 'locationStock', 'stockRequests', 'templateCosts']);

/**
 * Merge changed records into a ledger: a record with a known id replaces it in place; a new one
 * is added at the end. Collections not mentioned stay as they are.
 * @param {Record<string, any>} ledger
 * @param {Record<string, any[]>} changes
 */
export function mergeChanges(ledger, changes) {
  const next = { ...ledger };
  for (const [name, items] of Object.entries(changes ?? {})) {
    if (!Array.isArray(items)) continue;
    if (snapshots.has(name)) {
      next[name] = items;
      continue;
    }
    if (!items.length) continue;
    // Index only incoming changes. A one-line correction to a large ledger should
    // not allocate a second index for every historical record.
    const updates = new Map(items.map((item) => [item.id, item]));
    const list = [...(ledger[name] ?? [])];
    for (let i = 0; i < list.length && updates.size; i++) {
      const id = list[i].id;
      if (updates.has(id)) {
        list[i] = updates.get(id);
        updates.delete(id);
      }
    }
    for (const item of updates.values()) list.push(item);
    next[name] = list;
  }
  return next;
}
