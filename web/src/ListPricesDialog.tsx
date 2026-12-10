import { useId, useState } from 'react';
import Modal from './Modal';
import DialogActions from './DialogActions';
import CurrencyInput from './CurrencyInput';
import PriceTiersField, { type TierDraft, tierDraft, tiersFrom } from './PriceTiersField';
import PackPricesField, { type PackDraft, packDraft, packPricesFrom } from './PackPricesField';
import { money } from './domain.mjs';
import { currency } from './screen-money';
import { displayEvent } from './item-fields.mjs';
import { activeLists } from './price-lists.mjs';
import { baseService } from './branches.mjs';
import type { FieldEvent, ListPrice, Service } from './types';

type Draft = {
  price: string;
  min: string;
  more: '' | 'ranges' | 'packs';
  tiers: TierDraft;
  packs: PackDraft;
};
const draftOf = (e: ListPrice | undefined): Draft => ({
  price: e ? (e.price / 100).toFixed(2) : '',
  min: e?.min ? String(e.min) : '',
  more: e?.packs?.length ? 'packs' : e?.tiers?.length ? 'ranges' : '',
  tiers: tierDraft(e?.tiers),
  packs: packDraft(e?.packs),
});
const kobo = (text: string) => {
  try {
    return text.trim() ? money(text) : null;
  } catch {
    return null;
  }
};

/**
 * Products / Services → Price lists: the item's price on each list (Wholesale…), with its own
 * quantity ranges or packs and a minimum quantity. A list left without a price sells at retail.
 * At a branch with its own price for the item, the branch's own list prices (branch).
 */
export default function ListPricesDialog({
  service: shown,
  actor,
  busy,
  onSave,
  onClose,
  branch,
}: {
  /** A branch with its own prices: saves the branch's list prices for an item it prices itself. */
  branch?: { name: string; save: (serviceId: string, listPrices: Record<string, unknown>) => Promise<void> };
  service: Service;
  actor: { id: string; label: string };
  busy: boolean;
  onSave: (events: FieldEvent[]) => Promise<void>;
  onClose: () => void;
}) {
  // A branch with its own price for the item sets its own list prices; otherwise the business's.
  const atBranch = !!branch && !!shown.branchPriced;
  const service = atBranch ? shown : baseService(shown);
  const formId = useId();
  const lists = activeLists();
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(lists.map((l) => [l.id, draftOf(service.listPrices?.[l.id])])),
  );
  const [error, setError] = useState('');
  const note = `${atBranch && branch ? `${branch.name} price` : 'Retail price'} ${currency(service.price)}. A list left without a price sells at that price.`;
  const edit = (id: string, change: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [id]: { ...d[id], ...change } }));
  return (
    <Modal
      title={`Price lists: ${service.description}`}
      wide
      busy={busy}
      onClose={onClose}
      footer={
        <DialogActions form={formId} busy={busy} onCancel={onClose}>
          Save
        </DialogActions>
      }
    >
      <form
        id={formId}
        className="list-prices"
        onSubmit={async (e) => {
          e.preventDefault();
          setError('');
          try {
            // Lists no longer in use keep what they had.
            const listPrices: Record<string, unknown> = { ...(service.listPrices ?? {}) };
            for (const l of lists) {
              const d = drafts[l.id];
              if (!d.price.trim()) {
                delete listPrices[l.id];
                continue;
              }
              listPrices[l.id] = {
                price: money(d.price),
                min: d.min.trim() ? Number(d.min) : 0,
                tiers: d.more === 'ranges' ? tiersFrom(d.tiers) : [],
                packs: d.more === 'packs' ? packPricesFrom(d.packs) : [],
              };
            }
            if (atBranch && branch) {
              await branch.save(service.id, listPrices);
              onClose();
              return;
            }
            await onSave([
              displayEvent(
                service,
                {
                  icon: service.icon ?? '',
                  category: service.category ?? '',
                  tags: service.tags ?? [],
                  minQuantity: service.minQuantity ?? 0,
                  listPrices,
                },
                actor,
              ) as FieldEvent,
            ]);
            onClose();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
          }
        }}
      >
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        <p className="muted">{note}</p>
        {lists.map((l) => {
          const d = drafts[l.id];
          return (
            <fieldset key={l.id} className="list-price">
              <legend>{l.name}</legend>
              <div className="form-grid">
                <label>
                  {l.name} price (₦)
                  <CurrencyInput
                    aria-label={`${l.name} price (₦)`}
                    value={d.price}
                    placeholder="Retail price"
                    onValueChange={(price) => edit(l.id, { price })}
                  />
                </label>
                <label>
                  Least for the {l.name} price (optional)
                  <input
                    inputMode="numeric"
                    aria-label={`${l.name} minimum quantity`}
                    value={d.min}
                    placeholder="Any quantity"
                    onChange={(e) => edit(l.id, { min: e.target.value.replace(/[^0-9]/g, '') })}
                  />
                  <small>
                    Below it the retail price is used (or the sale is refused, as Business Settings say).
                  </small>
                </label>
                <label>
                  Bigger orders
                  <select
                    value={d.more}
                    onChange={(e) => edit(l.id, { more: e.target.value as Draft['more'] })}
                  >
                    <option value="">One price</option>
                    <option value="ranges">Quantity ranges</option>
                    <option value="packs">Pack prices</option>
                  </select>
                </label>
              </div>
              {d.more === 'ranges' && (
                <PriceTiersField
                  value={d.tiers}
                  onChange={(tiers) => edit(l.id, { tiers })}
                  basePrice={kobo(d.price)}
                />
              )}
              {d.more === 'packs' && (
                <PackPricesField
                  value={d.packs}
                  onChange={(packs) => edit(l.id, { packs })}
                  unitPrice={kobo(d.price)}
                />
              )}
            </fieldset>
          );
        })}
      </form>
    </Modal>
  );
}
