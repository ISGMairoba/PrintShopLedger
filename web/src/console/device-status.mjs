// What the console says about a device (console audit C-1, C-2). A device reports when it syncs,
// so its numbers are what it said last time: a device that has gone quiet is marked, with its unsent
// work, and one whose syncs keep failing comes first.
const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;

const days = (ms) => Math.max(1, Math.round(ms / DAY));

/**
 * @param {{ lastSeen: string, pending: number, held: number, signOutRequestedAt?: string|null,
 *   signedOutAt?: string|null, syncFailures?: number }} d
 * @returns {{ label: string, tone: 'good'|'warn'|'bad'|'muted', order: number }}
 */
export function deviceState(d, now = Date.now()) {
  const quiet = now - Date.parse(d.lastSeen);
  const unsent = d.pending + d.held > 0;
  if (d.signOutRequestedAt && (!d.signedOutAt || d.signedOutAt < d.signOutRequestedAt))
    return { label: 'Sign-out requested', tone: 'warn', order: 3 };
  if (d.signedOutAt && d.signOutRequestedAt) return { label: 'Signed out', tone: 'muted', order: 7 };
  if ((d.syncFailures ?? 0) > 0) return { label: 'Sync failing', tone: 'bad', order: 1 };
  if (quiet >= 7 * DAY)
    return {
      label: `Not seen for ${days(quiet)} days`,
      tone: unsent ? 'bad' : 'muted',
      order: unsent ? 2 : 8,
    };
  if (quiet >= DAY)
    return {
      label: `Quiet for ${days(quiet)} ${days(quiet) === 1 ? 'day' : 'days'}`,
      tone: unsent ? 'warn' : 'muted',
      order: unsent ? 2 : 6,
    };
  if (quiet < 15 * MINUTE) return { label: 'In use', tone: 'good', order: 4 };
  return { label: 'Idle', tone: 'muted', order: 5 };
}

/** Devices needing attention first, then the most recently seen. */
export function sortDevices(list, now = Date.now()) {
  return [...list].sort(
    (a, b) =>
      deviceState(a, now).order - deviceState(b, now).order ||
      Date.parse(b.lastSeen) - Date.parse(a.lastSeen),
  );
}
