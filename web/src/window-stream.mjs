import { saleJobExpander } from './materials.mjs';
import { differenceEvents, recoverLedger } from './ledger-verification.mjs';
import { validateDownload } from './sync-delta.mjs';

// Only pass the already authorized, trimmed copy. Send the manifest last so
// even a connection that drops during the summary can reuse completed blocks.
export function windowStream(ledger, known, cursor, headers) {
  return streamChanges(ledger, known, cursor, headers, true);
}

// Keep the JSON contract for existing verification clients. Only serialize
// one block per pull, and release the iterator when the device disconnects.
export function streamChanges(ledger, known, cursor, headers, events = false) {
  let expandSales;
  const iterator = differenceEvents(ledger, known, cursor, (name, block) => {
    if (name !== 'checkouts' || !block.some((c) => c?.jobsTrimmed)) return block;
    expandSales ??= saleJobExpander(ledger.jobs);
    return expandSales(block);
  });
  const encoder = new TextEncoder();
  let separator = '';
  const stream = new ReadableStream({
    start(controller) {
      if (!events) controller.enqueue(encoder.encode('{"changed":['));
    },
    async pull(controller) {
      const { value, done } = await iterator.next();
      if (done) throw Error('Missing ledger summary.');
      let text;
      if (events) text = 'data: ' + JSON.stringify(value) + '\n\n';
      else if (value.summary) text = '],' + JSON.stringify(value.summary).slice(1);
      else {
        text = separator + JSON.stringify(value.block);
        separator = ',';
      }
      controller.enqueue(encoder.encode(text));
      if (value.summary) {
        await iterator.return();
        controller.close();
      }
    },
    async cancel() {
      await iterator.return();
    },
  });
  return new Response(stream, {
    headers: {
      ...headers,
      'Content-Type': events ? 'text/event-stream' : 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

const interrupted = () => Error('Recent history download interrupted. Retry to resume.');
async function* events(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        if (!buffer.startsWith('data: ')) throw interrupted();
        const frame = buffer.slice(6, end);
        buffer = buffer.slice(end + 2);
        yield JSON.parse(frame);
      }
    }
    if (buffer + decoder.decode()) throw interrupted();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// Temporary blocks are never a workspace. Reconstruct exclusively from the new
// manifest, rechecking every digest (including previously staged rows).
export async function readWindow(cache, cutoff, invoke, check, progress) {
  await cache.begin('0');
  const blocks = new Map();
  let position = 0;
  while (position < 30000) {
    const saved = await cache.get('window', position);
    if (!saved) break;
    blocks.set(saved[0], saved[1]);
    position++;
  }
  await check();
  const result = await invoke([...blocks.keys()]);
  if (result.error) return result;
  let data = result.data;
  if (data instanceof Response) {
    let summary;
    let count = 0;
    for await (const event of events(data)) {
      if (summary) throw interrupted();
      if (event.summary) {
        summary = event.summary;
        continue;
      }
      const [key, rows] = event.block ?? [];
      if (!/^[0-9a-f]{64}$/.test(key) || !Array.isArray(rows) || rows.length > 256 || blocks.has(key))
        throw interrupted();
      blocks.set(key, rows);
      if (position < 30000) await cache.put('window', position++, event.block);
      count += rows.length;
      progress?.(count);
    }
    if (!summary) throw interrupted();
    try {
      data = await recoverLedger({ blocks: new Map() }, { ...summary, changed: [...blocks] }, '0');
    } catch (error) {
      await cache.clear();
      throw error;
    }
  }
  // Older functions reply with a single JSON copy during rolling deployments.
  validateDownload(data, true);
  if (data.ledger.historySummary?.cutoff !== cutoff) throw Error('History window changed. Retry sync.');
  await check();
  await cache.clear();
  return { data, error: null };
}
