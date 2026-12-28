// What a server error means for one waiting change, and when a refused change is held for review (sync
// audit, 25 and 27 Dec 2026). A refused change never stops unrelated work (sync-send.mjs): it waits,
// what depends on it waits with it, and it is tried again on every sync. Kinds of error:
// * review: the record changed elsewhere (PT409, 40001, P0002). Held for review at once.
// * refused: the server answered no to this change. A rule (P0001) may pass later (a customer added, a
//   setting changed), so it is held only after 5 refusals over at least 30 minutes. Data it can never
//   take (malformed, or breaking a constraint) is held at the second refusal.
// * busy: a passing server problem (a timeout, a lock, a function being updated). Never held.
// * access: signed out, access removed, subscription ended. Stops the queue on purpose, so the work
//   sends by itself once access is back.
// * offline: no answer. Stops the queue; nothing else would get through either.
// Before anything is held it must be clear that the change is refused, not that the server is failing
// for everyone (provenRefusal): something else was accepted, or enough time has passed without that.
// A held change stays on the device, the owner sees it in the Conflict Inbox, and changes that depend
// on it wait with it (sync-dependencies.mjs).

export const HOLD_AFTER = 5;
export const HOLD_MINUTES = 30;
/** Hours to wait when the server has accepted nothing since: a few changes, or many with one same answer. */
export const HOLD_HOURS_QUIET = 2;
export const HOLD_HOURS_ALL_ALIKE = 24;
/** This many changes refused with one same answer look like a failing server, not bad changes. */
export const ALL_ALIKE = 5;

const ACCESS = /access denied|subscription has ended|sign in|not a member|permission denied/i;

/**
 * @param {{ code?: string, message?: string } | null | undefined} error
 * @returns {'review' | 'refused' | 'busy' | 'access' | 'offline'}
 */
export function refusalKind(error) {
  const code = error?.code ?? '';
  const message = error?.message ?? '';
  if (['PT409', '40001', 'P0002'].includes(code)) return 'review';
  if (code === '42501' || code === 'PSLSB' || code.startsWith('PGRST3') || ACCESS.test(message))
    return 'access';
  if (!/^[0-9A-Z]{5}$/.test(code)) {
    // A function the server does not have yet (mid-update), or a request that took too long.
    return code === 'PGRST202' || /timed? ?out/i.test(message) ? 'busy' : 'offline';
  }
  if (code.startsWith('08')) return 'offline';
  return code === 'P0001' || code.startsWith('22') || code.startsWith('23') ? 'refused' : 'busy';
}
/** Whether a server error is the server refusing this change (not the network, access or a passing problem). */
export const isRefusal = (error) => !!error && refusalKind(error) === 'refused';

/**
 * Count a refusal of one change. Returns the new refusal record and whether it has been refused enough
 * to hold for review.
 * @param {Record<string, { count: number, firstAt: string, message: string }> | undefined} refusals
 * @param {string} eventId
 * @param {string} message
 * @param {Date} [now]
 * @param {string} [code] the server's error code
 */
export function noteRefusal(refusals, eventId, message, now = new Date(), code = 'P0001') {
  const before = refusals?.[eventId];
  const entry = {
    count: (before?.count ?? 0) + 1,
    firstAt: before?.firstAt ?? now.toISOString(),
    message,
  };
  const waited = now.getTime() - Date.parse(entry.firstAt) >= HOLD_MINUTES * 60000;
  const hold = code === 'P0001' ? entry.count >= HOLD_AFTER && waited : entry.count >= 2;
  return { refusals: { ...refusals, [eventId]: entry }, hold };
}

/** One answer from the server, without the names and numbers in it. */
const answer = (message) => message.replace(/"[^"]*"|'[^']*'|\d+/g, '');

/**
 * Whether it is the change that is refused, and not the server failing for everyone. Accepting anything
 * after the first refusal proves it. When nothing else gets through, time does: 2 hours for a few
 * changes or different answers, 24 hours when many changes all get one same answer.
 * @param {{ count: number, firstAt: string }} refusal
 * @param {{ acceptedAt?: string, messages: string[], now?: Date }} seen acceptedAt: when this device's
 *   last change was accepted; messages: the answer to every change refused in this sync.
 */
export function provenRefusal(refusal, { acceptedAt, messages, now = new Date() }) {
  if (acceptedAt && Date.parse(acceptedAt) >= Date.parse(refusal.firstAt)) return true;
  const alike = messages.length >= ALL_ALIKE && new Set(messages.map(answer)).size === 1;
  const hours = alike ? HOLD_HOURS_ALL_ALIKE : HOLD_HOURS_QUIET;
  return refusal.count >= HOLD_AFTER && now.getTime() - Date.parse(refusal.firstAt) >= hours * 3600000;
}

/** Forget refusals of changes no longer waiting (sent, held or discarded). */
export function keepRefusals(refusals, pendingIds) {
  if (!refusals) return refusals;
  const ids = new Set(pendingIds);
  return Object.fromEntries(Object.entries(refusals).filter(([id]) => ids.has(id)));
}

/**
 * The changes refused so far and still waiting here (not yet held for review), oldest first.
 * @param {any} state
 * @returns {{ id: string, message: string }[]}
 */
export const refusedChanges = (state) =>
  state.pending
    .filter((e) => state.syncRefusals?.[e.id] && !state.syncConflicts?.[e.id])
    .map((e) => ({ id: e.id, message: state.syncRefusals[e.id].message }));
