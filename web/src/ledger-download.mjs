import { mergeChanges, validateDownload } from './sync-delta.mjs';

const sections = ['jobs', 'payments', 'checkouts', 'materialHistory'];
const incomplete = () => Error('Incomplete branch download. Your saved copy is unchanged. Retry sync.');

// Each read has its own snapshot. Replay changes since the FIRST snapshot so writes
// during download cannot be skipped. No part is ever saved on its own.
/**
 * @param {ReturnType<typeof import('./download-cache.mjs').downloadCache> | null} [cache]
 * @param {(count:number)=>void} [progress]
 */
export async function assembleLedger(read, cache = null, progress = undefined) {
  const first = await read('core', null);
  if (first?.full === true && !first.part) {
    validateDownload(first, true);
    return first;
  }
  if (first?.part !== 'core' || sections.some((key) => key in (first.ledger ?? {}))) throw incomplete();
  const ledger = { ...first.ledger };
  validateDownload(
    { full: true, cursor: first.cursor, ledger: { ...ledger, jobs: [], payments: [], checkouts: [] } },
    true,
  );
  // Never restore the core from disk. Recheck branch access before reading staged
  // pages and replay from the earliest cursor, even after a browser restart.
  const origin = (await cache?.begin(first.cursor)) ?? first.cursor;
  let count = 0;
  // The four sections download side by side (each one page after another), so a large
  // jobs table cannot delay the newest payments and the wait is the longest section,
  // not the sum of all of them (issue #320).
  const readSection = async (key) => {
    const chunks = [];
    const seen = new Set();
    for (let page = 'start'; ; ) {
      if (seen.has(page)) throw incomplete();
      seen.add(page);
      const cached = await cache?.get(key, page);
      const reply = cached ?? (await read(key, null, page));
      const rows = reply?.ledger?.[key];
      const paged = reply?.page !== undefined;
      if (
        reply?.part !== key ||
        !Array.isArray(rows) ||
        typeof reply.cursor !== 'string' ||
        !/^\d{1,20}$/.test(reply.cursor) ||
        BigInt(reply.cursor) < BigInt(origin) ||
        (!paged && (page !== 'start' || reply.next != null)) ||
        (paged &&
          (reply.page !== page ||
            rows.length > 512 ||
            (reply.next !== null &&
              (typeof reply.next !== 'string' || !reply.next || rows.length === 0 || seen.has(reply.next)))))
      )
        throw incomplete();
      if (!cached && paged) await cache?.put(key, page, reply);
      chunks.push(rows);
      count += rows.length;
      progress?.(count);
      if (!reply.next) return chunks.reverse().flat();
      page = reply.next;
    }
  };
  // Let the other sections finish on a failure, so a retry finds their pages staged.
  const parts = await Promise.allSettled(sections.map(readSection));
  const failed = parts.find((part) => part.status === 'rejected');
  if (failed) throw failed.reason;
  sections.forEach((key, i) => {
    ledger[key] = /** @type {PromiseFulfilledResult<any[]>} */ (parts[i]).value;
  });
  const tail = await read(null, origin);
  validateDownload(tail, false, origin);
  const result = tail.full
    ? tail
    : { full: true, cursor: tail.cursor, ledger: mergeChanges(ledger, tail.ledger) };
  await cache?.clear();
  return result;
}

// Shared by the browser and both history functions. Keep the branch and auth
// client pinned for every request, including the final catch-up.
/**
 * @param {ReturnType<typeof import('./download-cache.mjs').downloadCache> | null} [cache]
 * @param {(count:number)=>void} [progress]
 */
export function readLedger(
  client,
  shopId,
  branch,
  check = async () => {},
  cache = null,
  progress = undefined,
  historyPage = (rows) => rows,
) {
  return assembleLedger(
    async (part, since, page) => {
      await check();
      const request = client.rpc('get_ledger_changes', { p_shop: shopId, p_since: since, p_slim: true });
      if (branch) request.setHeader('x-psl-branch', branch);
      request.setHeader('x-psl-costs', '1');
      if (part) request.setHeader('x-psl-part', part);
      if (page) request.setHeader('x-psl-page', page);
      const { data, error } = await request.abortSignal(AbortSignal.timeout(60000));
      if (error) throw Error(error.message);
      if (part === 'materialHistory' && Array.isArray(data?.ledger?.materialHistory))
        data.ledger.materialHistory = historyPage(data.ledger.materialHistory);
      return data;
    },
    cache,
    progress,
  );
}
