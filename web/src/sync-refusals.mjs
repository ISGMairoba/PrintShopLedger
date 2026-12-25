// One change the server keeps refusing must not stop everything else on the device (sync audit,
// 25 Dec 2026). Before, any refusal paused the whole queue until someone fixed the server or the
// change; one bad change could hold a day's sales on a phone.
//
// A refusal counts when the server answered with a database error code and it is not about access
// (signed out, access removed, subscription ended): those stop the queue on purpose, so the work
// sends by itself once access is back. A change refused 5 times over at least 30 minutes is held for
// review like a conflict: it stays on the device, the owner sees it in the Conflict Inbox, and
// changes that depend on it wait with it (sync-dependencies.mjs).

export const HOLD_AFTER = 5;
export const HOLD_MINUTES = 30;

const ACCESS = /access denied|subscription has ended|sign in|not a member|permission denied/i;

/**
 * Whether a server error is the server refusing this change (not the network or access).
 * @param {{ code?: string, message?: string } | null | undefined} error
 */
export function isRefusal(error) {
  const code = error?.code ?? '';
  if (!/^[0-9A-Z]{5}$/.test(code)) return false;
  if (code === '42501' || code === 'PSLSB' || code === '57014' || code.startsWith('08')) return false;
  if (code.startsWith('PGRST')) return false;
  return !ACCESS.test(error?.message ?? '');
}

/**
 * Count a refusal of one change. Returns the new refusal record and whether to hold the change now.
 * @param {Record<string, { count: number, firstAt: string, message: string }> | undefined} refusals
 * @param {string} eventId
 * @param {string} message
 */
export function noteRefusal(refusals, eventId, message, now = new Date()) {
  const before = refusals?.[eventId];
  const entry = {
    count: (before?.count ?? 0) + 1,
    firstAt: before?.firstAt ?? now.toISOString(),
    message,
  };
  const waited = now.getTime() - Date.parse(entry.firstAt) >= HOLD_MINUTES * 60000;
  return { refusals: { ...refusals, [eventId]: entry }, hold: entry.count >= HOLD_AFTER && waited };
}

/** Forget refusals of changes no longer waiting (sent, held or discarded). */
export function keepRefusals(refusals, pendingIds) {
  if (!refusals) return refusals;
  const ids = new Set(pendingIds);
  return Object.fromEntries(Object.entries(refusals).filter(([id]) => ids.has(id)));
}
