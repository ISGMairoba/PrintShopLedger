// Runs device-cleanup.mjs against this device's storage. Kept apart so its rules can be tested alone.
import { clearSignedOut, scopesOnDevice, shopOf, signedOutKey } from './device-cleanup.mjs';
import { readSealed } from './pin-store';
import { clearCopy, databaseKeys } from './storage';

const lockName = (scope: string) => `psl-open:${scope}`;

/**
 * Say that this window is using a copy (it may hold a form that is not saved yet), until the returned
 * function is called. Another window never clears a copy in use.
 */
export function copyInUse(scope: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  void navigator.locks?.request(lockName(scope), { mode: 'shared' }, () => held).catch(() => undefined);
  return () => release();
}

/** Note that someone signed out (not only locked), so their copy may be cleared. */
export function noteSignedOut(scope: string) {
  try {
    // The first time counts, until they sign in again.
    if (!localStorage.getItem(signedOutKey(scope)))
      localStorage.setItem(signedOutKey(scope), new Date().toISOString());
  } catch {
    // Without the note the copy goes when the next person signs in.
  }
}
export function noteSignedIn(scope: string) {
  try {
    localStorage.removeItem(signedOutKey(scope));
  } catch {}
}

/** The business itself was signed out of this device: so was everyone in it. */
export async function noteBusinessSignedOut(shopId: string) {
  for (const scope of scopesOnDevice(await databaseKeys(), Object.keys(localStorage)))
    if (shopOf(scope) === shopId) noteSignedOut(scope);
}

export async function clearSignedOutCopies(current: string) {
  const none = { cleared: [] as string[], kept: [] as { scope: string; why: string[] }[] };
  // Without locks (very old browsers) another window can't be ruled out, so nothing is cleared.
  if (!navigator.locks) return none;
  const storageKeys = Object.keys(localStorage);
  return clearSignedOut({
    scopes: async () => scopesOnDevice(await databaseKeys(), storageKeys),
    remembered: async (shopId: string) =>
      ((await readSealed<{ userId: string }[]>(`people:${shopId}`)) ?? []).map((p) => p.userId),
    clear: clearCopy,
    alone: <T>(scope: string, work: () => Promise<T>) =>
      navigator.locks.request(lockName(scope), { ifAvailable: true }, (lock) =>
        lock ? work() : null,
      ) as Promise<T | null>,
    storage: localStorage,
    current,
  });
}
