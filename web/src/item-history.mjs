// An item's history (Services and Products → History): what get_item_history returns, in words.
// Costs are never in it. Newest first.
const words = {
  'service.archived': 'Archived',
  'service.restored': 'Restored',
  'service.display_set': 'Icon, code, tags or price lists changed',
};

/**
 * @param {any[]} rows newest first
 * @param {Record<string, string>} names branch names by id
 * @param {(kobo: number) => string} money
 * @returns {{ at: string, by: string, text: string }[]}
 */
export function itemHistoryLines(rows, names, money) {
  const name = (id) => (id ? (names[id] ?? 'a removed branch') : 'the business (shared)');
  const list = (ids) => ids.map(name).join(', ');
  return rows.map((row, i) => {
    const line = { at: row.at, by: row.by || 'Unknown' };
    if (row.type === 'owner') {
      const stopped = row.soldBefore.filter((b) => !row.soldAfter.includes(b));
      const started = row.soldAfter.filter((b) => !row.soldBefore.includes(b));
      const parts = [
        (row.from ?? null) === (row.to ?? null)
          ? `Where it is sold changed (owner: ${name(row.to)}).`
          : `Owner changed from ${name(row.from)} to ${name(row.to)}.`,
      ];
      if (stopped.length) parts.push(`Stopped selling at ${list(stopped)}.`);
      if (started.length) parts.push(`Started selling at ${list(started)}.`);
      if (!stopped.length && !started.length)
        parts.push(`Still sold at ${list(row.soldAfter) || 'no branch'}.`);
      parts.push(`Reason: ${row.reason}`);
      return { ...line, text: parts.join(' ') };
    }
    if (row.type === 'service.created')
      return { ...line, text: `Added as “${row.description}” at ${money(row.price)}` };
    if (row.type === 'service.updated') {
      const last = rows.slice(i + 1).find((r) => r.description !== undefined);
      const changes = [];
      if (last && last.description !== row.description)
        changes.push(`name “${last.description}” → “${row.description}”`);
      if (last && last.price !== row.price) changes.push(`price ${money(last.price)} → ${money(row.price)}`);
      return { ...line, text: changes.length ? `Edited: ${changes.join(', ')}` : 'Edited: other details' };
    }
    return { ...line, text: words[row.type] ?? row.type };
  });
}
