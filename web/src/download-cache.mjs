// Temporary pages share the device database but never the ledger or outbox key range.
// Integrity and expiry are independent of the saved workspace. Failure to stage
// (e.g. quota) still allows an in-memory download.
const lifetime = 6 * 60 * 60 * 1000;
async function checksum(value) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(hash)).join('.');
}
export function downloadCache(store, branch, now = Date.now()) {
  let origin;
  let enabled = true;
  async function clear() {
    try {
      await store.clear();
    } catch {
      enabled = false;
    }
  }
  return {
    clear,
    async begin(cursor) {
      try {
        const meta = await store.get('meta');
        if (
          meta?.branch === branch &&
          typeof meta.cursor === 'string' &&
          /^\d{1,20}$/.test(meta.cursor) &&
          BigInt(meta.cursor) <= BigInt(cursor) &&
          now >= meta.started &&
          now - meta.started < lifetime
        ) {
          origin = meta.cursor;
          return origin;
        }
        await clear();
        origin = cursor;
        if (enabled) await store.put('meta', { branch, cursor, started: now });
      } catch {
        enabled = false;
      }
      return cursor;
    },
    async get(key, page) {
      if (!enabled) return;
      try {
        const saved = await store.get(key + ':' + page);
        if (saved && saved.hash === (await checksum([branch, origin, key, page, saved.reply])))
          return saved.reply;
      } catch {
        enabled = false;
      }
    },
    async put(key, page, reply) {
      if (!enabled) return;
      try {
        await store.put(key + ':' + page, {
          reply,
          hash: await checksum([branch, origin, key, page, reply]),
        });
      } catch {
        enabled = false;
        await clear();
      }
    },
  };
}
