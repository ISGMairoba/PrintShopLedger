// This device's copy of each person's PIN hash, encrypted (AES-GCM) with a key the browser keeps
// and never lets the app read out (a non-extractable CryptoKey in IndexedDB). Also whether the
// screen is locked and how many wrong PINs were tried, so reloading the page stays locked.
// If the device's stored data is cleared while locked, the person must sign in with their password
// (lockedFlag in localStorage notices it).

const DB = 'printshopledger-pin';
const STORE = 'pins';
const KEY_ID = '__key__';

export type PinRecord = { hash: string; tries: number; locked: boolean };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
// The key is made the first time anything is sealed. Two first uses at once (a sign-in keeping the
// person while their PIN is saved) must not make two keys: the second would replace the first, and
// whatever was sealed with the first could no longer be read (a remembered person or PIN lost on a
// new device). So one making at a time in this page, and `add` keeps the first key if another tab
// made one meanwhile.
let making: Promise<CryptoKey> | null = null;
async function deviceKey(): Promise<CryptoKey> {
  const saved = await run<CryptoKey | undefined>('readonly', (s) => s.get(KEY_ID));
  if (saved) return saved;
  making ??= makeKey().finally(() => {
    making = null;
  });
  return making;
}
async function makeKey(): Promise<CryptoKey> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  try {
    await run('readwrite', (s) => s.add(key, KEY_ID));
    return key;
  } catch (error) {
    const other = await run<CryptoKey | undefined>('readonly', (s) => s.get(KEY_ID));
    if (other) return other;
    throw error;
  }
}
const id = (scope: string, userId: string) => `${scope}:${userId}`;
const flag = (scope: string) => `printshopledger:locked:v1:${scope}`;

/** Anything kept encrypted on this device under a name (PINs, remembered people). */
export async function readSealed<T>(name: string): Promise<T | null> {
  try {
    const box = await run<{ iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer } | undefined>('readonly', (s) =>
      s.get(name),
    );
    if (!box) return null;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, await deviceKey(), box.data);
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return null;
  }
}
export async function writeSealed(name: string, value: unknown) {
  if (value === null || value === undefined) {
    await run('readwrite', (s) => s.delete(name));
    return;
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await deviceKey(),
    new TextEncoder().encode(JSON.stringify(value)),
  );
  await run('readwrite', (s) => s.put({ iv, data }, name));
}
export const readPin = (scope: string, userId: string) => readSealed<PinRecord>(id(scope, userId));
export const writePin = (scope: string, userId: string, record: PinRecord | null) =>
  writeSealed(id(scope, userId), record);

/** Which person this device is locked for (also kept outside the encrypted store, see above). */
export function lockedFlag(scope: string): string | null {
  try {
    return localStorage.getItem(flag(scope));
  } catch {
    return null;
  }
}
export function setLockedFlag(scope: string, userId: string | null) {
  try {
    if (userId) localStorage.setItem(flag(scope), userId);
    else localStorage.removeItem(flag(scope));
  } catch {}
}
