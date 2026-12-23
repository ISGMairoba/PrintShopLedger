// Keep the server's order. End blocks at stable record IDs so a single insertion
// doesn't move every following boundary. Cap block size even for unusual IDs.
function boundary(id) {
  let value = 0;
  for (const char of String(id)) value = Math.imul(31, value) + char.charCodeAt(0);
  return (value & 127) === 0;
}
async function digest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}
async function* scanLedger(ledger, expand) {
  const order = [];
  const metadata = [];
  for (const [name, rows] of Object.entries(ledger)) {
    if (!Array.isArray(rows)) {
      metadata.push([name, rows]);
      continue;
    }
    const keys = [];
    let start = 0;
    for (let i = 0; i < rows.length; i++) {
      if (i + 1 === rows.length || i - start >= 255 || boundary(rows[i]?.id)) {
        const block = expand(name, rows.slice(start, i + 1));
        const key = await digest([name, block]);
        keys.push(key);
        yield { key, block };
        start = i + 1;
      }
    }
    order.push([name, keys]);
  }
  yield { order, metadata };
}

const identity = (_, block) => block;
export async function indexLedger(ledger) {
  const blocks = new Map();
  for await (const part of scanLedger(ledger, identity)) {
    if (part.order) return { order: part.order, metadata: part.metadata, blocks };
    blocks.set(part.key, part.block);
  }
  throw Error('Missing ledger summary.');
}

export async function* differenceEvents(ledger, known, cursor, expand = identity) {
  const seen = new Set(known);
  for await (const { key, block, order, metadata } of scanLedger(ledger, expand)) {
    if (order) {
      yield { summary: { order, metadata, cursor, checksum: await digest([order, metadata, cursor]) } };
    } else if (!seen.has(key)) {
      seen.add(key);
      yield { block: [key, block] };
    }
  }
}

// The phone sends only digests. Never use the client's list to select records
// from the database. Only the caller's authorized branch copy can be returned.
export async function differences(ledger, known, cursor) {
  const changed = [];
  for await (const event of differenceEvents(ledger, known, cursor)) {
    if (event.summary) return { ...event.summary, changed };
    changed.push(event.block);
  }
  throw Error('Missing ledger summary.');
}

export async function recoverLedger(local, reply, previous) {
  const { order, metadata, changed, cursor, checksum } = reply;
  if (
    !Array.isArray(order) ||
    !Array.isArray(metadata) ||
    !Array.isArray(changed) ||
    typeof cursor !== 'string' ||
    !/^\d{1,20}$/.test(cursor) ||
    BigInt(cursor) < BigInt(previous) ||
    (await digest([order, metadata, cursor])) !== checksum
  )
    throw Error('Invalid verification summary.');
  const incoming = new Map(changed);
  const entries = [...metadata];
  for (const [name, keys] of order) {
    const rows = [];
    for (const key of keys) {
      const block = local.blocks.get(key) ?? incoming.get(key);
      if (!Array.isArray(block) || (!local.blocks.has(key) && (await digest([name, block])) !== key))
        throw Error('Incomplete repair. Retry verification.');
      rows.push(...block);
    }
    entries.push([name, rows]);
  }
  return { ledger: Object.fromEntries(entries), cursor, full: true };
}
