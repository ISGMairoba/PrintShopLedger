// Sending the changes waiting on this device, in order (cloud.ts synchronize). A change the server
// refuses waits by itself: what depends on it (the same customer, job, material…) waits with it, and
// everything else is sent. See sync-refusals.mjs for what each kind of error means.
import { blockedWork } from './sync-dependencies.mjs';
import { isRefusal, keepRefusals, noteRefusal, provenRefusal, refusalKind } from './sync-refusals.mjs';

/** New refusals in one sync, with nothing accepted, that mean the server is refusing everything. */
const TOO_MANY = 5;
/** Passing problems in one sync, with nothing accepted, that mean the server is struggling. */
const TOO_BUSY = 2;

const paused = (message) => Error('Sync paused: ' + message + '. Your pending work is still saved locally.');

/**
 * Whether a hold that could not be uploaded for review may simply stay on this device: remote review
 * can't take this kind of change yet, or refused it. (No connection is not an answer.)
 */
export const staysHeldHere = (error) =>
  /Invalid conflict operation/.test(error?.message ?? '') || isRefusal(error);

/**
 * @param {{
 *   read: () => Promise<any>,
 *   mutate: (change: (state: any) => any) => Promise<any>,
 *   check: () => Promise<void>,
 *   send: (event: any) => Promise<{ code?: string, message: string } | null>,
 *   upload: (event: any, message: string) => Promise<{ code?: string, message: string } | null>,
 *   now?: () => Date,
 * }} io check: throws when the person signed in changed; send and upload: the server's error, or null.
 * @returns {Promise<{ sent: number, waiting: { id: string, kind: string, message: string }[] }>}
 */
export async function sendPending({ read, mutate, check, send, upload, now = () => new Date() }) {
  let sent = 0,
    fresh = 0,
    busy = 0;
  /** @type {{ id: string, kind: string, message: string }[]} */
  const waiting = [];
  const aside = new Set();
  /** Refused often enough to hold, once it is clear the change is refused and not everything. */
  const toHold = [];

  const hold = async (event, message) => {
    // Persist the hold before uploading it for review.
    await check();
    await mutate((current) => ({
      ...current,
      syncConflicts: { ...current.syncConflicts, [event.id]: message },
    }));
    const error = await upload(event, message);
    if (error && !staysHeldHere(error))
      throw Error(
        'Could not send the conflict for remote review: ' +
          error.message +
          '. Pending work is saved locally.',
      );
    await check();
  };

  for (const event of (await read()).pending) {
    await check();
    const current = await read();
    if (
      !current.pending.some((item) => item.id === event.id) ||
      blockedWork(current, aside).eventIds.has(event.id)
    )
      continue;
    const error = await send(event);
    if (!error) {
      await check();
      sent++;
      await mutate((state) => {
        const pending = state.pending.filter((item) => item.id !== event.id);
        return {
          ...state,
          pending,
          syncAcceptedAt: now().toISOString(),
          syncRefusals: keepRefusals(
            state.syncRefusals,
            pending.map((item) => item.id),
          ),
        };
      });
      continue;
    }
    // A team work record the server refuses (Team work switched off meanwhile, a rule it breaks) is
    // set aside with its reason so the rest still syncs: it records who did work, not money or stock.
    if (
      event.kind.startsWith('team.') &&
      !event.kind.startsWith('team.payout') &&
      /^(P0001|PT409|42501)$/.test(error.code ?? '')
    ) {
      await check();
      await mutate((state) => ({
        ...state,
        pending: state.pending.filter((item) => item.id !== event.id),
        teamRefused: [
          ...(state.teamRefused ?? []).slice(-49),
          { kind: event.kind, jobId: event.data.jobId, message: error.message, at: now().toISOString() },
        ],
      }));
      continue;
    }
    const kind = refusalKind(error);
    // access: they may still be a member with fewer rights, so the caller refreshes their copy first.
    if (kind === 'access') throw Object.assign(paused(error.message), { access: true });
    if (kind === 'offline') throw paused(error.message);
    if (kind === 'review') {
      await hold(event, error.message);
      continue;
    }
    aside.add(event.id);
    waiting.push({ id: event.id, kind: event.kind, message: error.message });
    if (kind === 'busy') {
      if (++busy >= TOO_BUSY && !sent) throw paused(error.message);
      continue;
    }
    await check();
    // Only new refusals count towards "the server refuses everything", so work behind changes already
    // known to be refused is still reached.
    if (!current.syncRefusals?.[event.id]) fresh++;
    let enough = false;
    await mutate((state) => {
      const noted = noteRefusal(state.syncRefusals, event.id, error.message, now(), error.code);
      enough = noted.hold;
      return { ...state, syncRefusals: noted.refusals };
    });
    if (enough) toHold.push([event, error.message]);
    if (fresh >= TOO_MANY && !sent) throw paused(error.message);
  }
  // Give a change up for review only when it is the change, not the server: it was the only one tried,
  // or provenRefusal says so.
  const last = await read();
  const refused = waiting.filter((w) => last.syncRefusals?.[w.id]);
  const seen = { acceptedAt: last.syncAcceptedAt, messages: refused.map((w) => w.message), now: now() };
  const only = waiting.length === 1;
  for (const [event, message] of toHold) {
    const refusal = last.syncRefusals?.[event.id];
    if (!only && !(refusal && provenRefusal(refusal, seen))) continue;
    await hold(event, message);
    waiting.splice(
      waiting.findIndex((w) => w.id === event.id),
      1,
    );
  }
  return { sent, waiting };
}
