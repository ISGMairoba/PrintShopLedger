// The sale's price list picker and the note on a line below its list's minimum (price-lists.mjs).
import { activeLists, belowListNote, listedService, maySwitchList } from './price-lists.mjs';
import type { Service } from './types';

/** The sale's price list (Retail, Wholesale…), when price lists are on. Only the rank allowed may change it. */
export function PriceListPick({
  value,
  customerList: own,
  onChange,
}: {
  value: string;
  customerList: string;
  onChange: (list: string) => void;
}) {
  const lists = activeLists();
  if (!lists.length) return null;
  const may = maySwitchList();
  return (
    <label className="price-list-pick">
      Prices
      <select
        aria-label="Prices"
        value={value}
        disabled={!may}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Retail</option>
        {lists.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
      {!may && <small>The customer's price list. An Admin can change it.</small>}
      {may && value !== own && <small className="stock-near-text">Not this customer's usual prices.</small>}
    </label>
  );
}
/** A line below its price list's minimum quantity: sold at retail (or refused), with a note. */
export function ListNote({
  service,
  list,
  quantity,
}: {
  service: Service | undefined;
  list: string;
  quantity: string | number;
}) {
  if (!service) return null;
  let note = '',
    blocked = false;
  try {
    note = belowListNote(list, listedService(service, list, Number(quantity) || 0).below);
  } catch (error) {
    note = error instanceof Error ? error.message : '';
    blocked = true;
  }
  return note ? (
    <small className={blocked ? 'danger-text' : 'stock-near-text'} data-list-note>
      {note}
    </small>
  ) : null;
}
