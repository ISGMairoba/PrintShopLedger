import { mergeChanges, validateDownload } from './sync-delta.mjs';

const sections = ['jobs', 'payments', 'checkouts', 'materialHistory'];
const incomplete = () => Error('Incomplete branch download. Your saved copy is unchanged. Retry sync.');

// Each read has its own snapshot. Replay changes since the FIRST snapshot so writes
// during download cannot be skipped. No part is ever saved on its own.
export async function assembleLedger(read) {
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
  for (const key of sections) {
    const reply = await read(key, null);
    if (
      reply?.part !== key ||
      !Array.isArray(reply.ledger?.[key]) ||
      typeof reply.cursor !== 'string' ||
      !/^\d{1,20}$/.test(reply.cursor) ||
      BigInt(reply.cursor) < BigInt(first.cursor)
    )
      throw incomplete();
    ledger[key] = reply.ledger[key];
  }
  const tail = await read(null, first.cursor);
  validateDownload(tail, false, first.cursor);
  return tail.full ? tail : { full: true, cursor: tail.cursor, ledger: mergeChanges(ledger, tail.ledger) };
}
