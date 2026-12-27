// Quotations → Duplicate: which old line each new line was copied from, and what to say about prices.
// The old price follows the line itself, so removing, adding or repeating items never compares one
// line with another's price (audit Q1, Q2).

/**
 * New ids for a quotation's lines, and the line each was copied from.
 * @param {any} quote
 * @param {() => string} newId
 * @returns {{ ids: string[], origins: Map<string, any> }}
 */
export function copyQuotationLines(quote, newId) {
  const ids = quote.lines.map(() => newId());
  return { ids, origins: new Map(ids.map((id, i) => [id, quote.lines[i]])) };
}

/**
 * A copied line's old price when today's is different; null when it is the same, the line now holds
 * another item, or it was not copied.
 * @param {Map<string, any>} origins
 * @param {{ id: string, serviceId: string }} item
 * @param {{ unitPrice: number } | undefined} priced
 * @returns {number | null}
 */
export function previousPrice(origins, item, priced) {
  const was = origins.get(item.id);
  if (!was || !priced || was.serviceId !== item.serviceId || was.unitPrice === priced.unitPrice) return null;
  return was.unitPrice;
}

/**
 * @param {{ quote: any, origins: Map<string, any>, items: { id: string, serviceId: string }[],
 *   priced: { total: number, lines: { unitPrice: number }[] } | null, error: string,
 *   money: (kobo: number) => string }} input
 */
export function copyPriceNote({ quote, origins, items, priced, error, money }) {
  if (!priced)
    return `Today's prices could not be worked out yet: ${error || 'check the items below.'} The total was ${money(quote.total)}.`;
  const moved = items.filter((item, i) => previousPrice(origins, item, priced.lines[i]) !== null).length;
  const same = priced.total === quote.total;
  const total = `The total is now ${money(priced.total)} (it was ${money(quote.total)}).`;
  if (!moved) return `Prices are today's, the same as before.${same ? '' : ` ${total}`}`;
  return `Prices are today's: ${moved} price${moved === 1 ? '' : 's'} changed, marked below. ${
    same ? `The total is still ${money(quote.total)}.` : total
  }`;
}
