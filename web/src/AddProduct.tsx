import { useState, type FormEvent } from 'react';
import Modal from './Modal';
import Icon from './Icon';
import CurrencyInput from './CurrencyInput';
import PackPricesField, { packDraft, packPricesFrom, type PackDraft } from './PackPricesField';
import PriceTiersField, { tierDraft, tiersFrom, type TierDraft } from './PriceTiersField';
import { useFeedbackMessage } from './Feedback';
import { useBusinessOptions } from './BusinessOptionsContext';
import { useWords } from './Words';
import { emptyLedger, money } from './domain.mjs';
import { newVariantProductEvents } from './variants.mjs';
import ItemLookFields, { blankLook, codeTaken, type ItemLook } from './ItemLookFields';
import { cleanCode, cleanTags, displayEvent } from './item-fields.mjs';
import FormulaNameSection, { FormulaNameField, sectionHelp } from './FormulaName';
import { formulaNameProblem } from './formula-names.mjs';
import type { FieldEvent, Material, MaterialEvent, Service, ServiceEvent } from './types';

const blankVariant = () => ({ name: '', stock: '', minimum: '', key: '' });
const blankVariants = () => [blankVariant(), blankVariant()];

/**
 * Add product: a thing sold off the shelf, entered once (name, unit, price, stock). The app keeps
 * its stock item and its shelf item together, so nobody has to link them. It can come in variants
 * (sizes, colours…), each with its own stock.
 */
export default function AddProduct({
  services,
  materials,
  busy,
  actor,
  onSaveMany,
  onClose,
  from,
}: {
  services: Service[];
  materials: Material[];
  busy: boolean;
  actor: { id: string; label: string };
  onSaveMany: (events: (MaterialEvent | ServiceEvent | FieldEvent)[]) => Promise<void>;
  onClose: () => void;
  /** Duplicate: a new product filled in from this one, with its own new stock item (opening stock 0). */
  from?: Service;
}) {
  const { w } = useWords();
  const units = useBusinessOptions().materialUnits;
  const [error, setError] = useFeedbackMessage('error');
  const fromMaterial = from ? materials.find((m) => m.id === from.materialId) : undefined;
  const [packs, setPacks] = useState<PackDraft>(() => packDraft(from?.packPrices));
  const [tiers, setTiers] = useState<TierDraft>(() => tierDraft(from?.priceTiers));
  const [pricing, setPricing] = useState<'packs' | 'ranges'>(from?.priceTiers?.length ? 'ranges' : 'packs');
  const [priceText, setPriceText] = useState(from ? (from.price / 100).toFixed(2) : '');
  const [withVariants, setWithVariants] = useState(false);
  const [variantRows, setVariantRows] = useState(blankVariants);
  // Icon, category, code and tags (optional): how it shows on the Quick sale screen.
  // A code belongs to one item, so the copy starts without one.
  const [look, setLook] = useState<ItemLook>(() =>
    from
      ? {
          ...blankLook(),
          icon: from.icon ?? '',
          category: from.category ?? '',
          tags: from.tags ?? [],
          minQuantity: from.minQuantity ? String(from.minQuantity) : '',
        }
      : blankLook(),
  );
  const [tagText, setTagText] = useState('');
  // Its formula name for pricing templates (one item; each variant has its own, in its row).
  const [formulaName, setFormulaName] = useState('');
  const named = variantRows.filter((r) => r.name.trim());
  const checkName = (key: string, taken: string[] = []) => {
    const problem = formulaNameProblem(key, { services, taken });
    if (problem) throw Error(problem);
  };
  const [name, setName] = useState(from ? `${from.description} (copy)`.slice(0, 160) : '');
  /** The new item(s) with their look: a display event after each item it creates. */
  const withLook = (events: (MaterialEvent | ServiceEvent)[]) => {
    const tags = tagText.trim() ? cleanTags([...look.tags, tagText]) : look.tags;
    if (!look.icon && !look.category.trim() && !look.code.trim() && !tags.length && !look.minQuantity)
      return events;
    if (codeTaken(services, look.code)) throw Error(`Another item already has the code ${look.code.trim()}.`);
    const created = events.filter((e) => e.kind === 'service.created') as ServiceEvent[];
    return [
      ...events,
      ...created.map(
        (e) =>
          displayEvent(
            { id: e.data.id, version: 1 },
            {
              icon: look.icon,
              category: look.category,
              tags,
              minQuantity: look.minQuantity ?? '',
              // A code belongs to one item: variants each need their own (Icon, category, code & tags).
              code: created.length === 1 ? cleanCode(look.code) : '',
            },
            actor,
          ) as FieldEvent,
      ),
    ];
  };
  const ledgerFor = () => ({ ...emptyLedger(), services, materials });
  const kobo = (text: string) => {
    try {
      return money(text || '0');
    } catch {
      return null;
    }
  };
  async function submitProduct(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    setError('');
    try {
      const name = String(data.get('name')).trim();
      const price = money(String(data.get('price')));
      const stock = Number(data.get('stock') || 0),
        minimum = Number(data.get('minimumStock') || 0);
      if (!name) throw Error(w('Enter a product name.'));
      if (withVariants) {
        named.forEach((r, i) =>
          checkName(
            r.key,
            named
              .slice(0, i)
              .map((x) => x.key)
              .filter(Boolean),
          ),
        );
        await onSaveMany(
          withLook(
            newVariantProductEvents(
              ledgerFor(),
              {
                name,
                unit: String(data.get('unit')).trim(),
                price,
                packPrices: pricing === 'ranges' ? [] : packPricesFrom(packs),
                priceTiers: pricing === 'ranges' ? tiersFrom(tiers) : [],
                variants: variantRows,
              },
              actor,
            ),
          ),
        );
        onClose();
        return;
      }
      checkName(formulaName);
      if (!Number.isFinite(stock) || stock < 0) throw Error('Opening stock must be zero or more.');
      const at = new Date().toISOString();
      const audit = { modifiedBy: actor.id, modifiedByLabel: actor.label, modifiedAt: at };
      const materialId = crypto.randomUUID();
      await onSaveMany(
        withLook([
          {
            id: crypto.randomUUID(),
            kind: 'material.created',
            data: {
              id: materialId,
              name,
              available: Math.round(stock * 1000) / 1000,
              measurementUnit: String(data.get('unit')).trim(),
              requireSize: !!fromMaterial?.requireSize,
              minimumStock: Math.round(minimum * 1000) / 1000,
              reason: 'Opening stock',
              ...audit,
            },
          },
          {
            id: crypto.randomUUID(),
            kind: 'service.created',
            data: {
              id: crypto.randomUUID(),
              description: name,
              materialId,
              price,
              shelfItem: true,
              ...(formulaName ? { costing: { key: formulaName } } : {}),
              packPrices: pricing === 'ranges' ? [] : packPricesFrom(packs),
              priceTiers: pricing === 'ranges' ? tiersFrom(tiers) : [],
              ...audit,
            },
          },
        ]),
      );
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the product.');
    }
  }
  return (
    <Modal title={from ? 'Duplicate product' : 'Add product'} busy={busy} onClose={onClose}>
      {error && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}
      <p className="muted">
        {w(
          'Creates the stock item and a matching shelf item in one step. Selling it takes it out of stock and marks it Collected.',
        )}
      </p>
      <form onSubmit={submitProduct}>
        <fieldset disabled={busy}>
          <div className="form-grid hint-grid">
            <label>
              Product name
              <input
                name="name"
                maxLength={160}
                placeholder="e.g. Blue biro pen"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Unit
              <select
                name="unit"
                defaultValue={fromMaterial?.measurementUnit ?? (units.includes('piece') ? 'piece' : units[0])}
              >
                {[...new Set([...(fromMaterial ? [fromMaterial.measurementUnit] : []), ...units])].map(
                  (unit) => (
                    <option key={unit}>{unit}</option>
                  ),
                )}
              </select>
            </label>
            <label>
              Price (₦)
              <CurrencyInput
                name="price"
                required
                defaultValue={from ? (from.price / 100).toFixed(2) : undefined}
                onValueChange={setPriceText}
              />
            </label>
            {!withVariants && (
              <>
                <label>
                  Opening stock
                  <input name="stock" type="number" min="0" step="0.001" defaultValue="0" />
                </label>
                <label>
                  Minimum stock
                  <input
                    name="minimumStock"
                    type="number"
                    min="0"
                    step="0.001"
                    defaultValue={String(fromMaterial?.minimumStock ?? 0)}
                  />
                  <small>Shows a low-stock warning at or below this.</small>
                </label>
              </>
            )}
          </div>
          <label className="check-label">
            <input
              type="checkbox"
              checked={withVariants}
              onChange={(e) => setWithVariants(e.target.checked)}
            />
            Comes in variants (colours, sizes…)
          </label>
          {withVariants && (
            <fieldset className="variant-rows">
              <legend>Variants</legend>
              <p className="muted">
                Each variant keeps its own stock. They share the price and pack prices, and each is priced on
                its own: pieces of different variants never make up a pack.
              </p>
              {variantRows.map((row, index) => (
                <div className="variant-row" key={index}>
                  <label>
                    Variant
                    <input
                      aria-label={`Variant ${index + 1} name`}
                      maxLength={60}
                      placeholder={['e.g. Pink', 'e.g. Blue', 'e.g. White'][index] ?? 'Name'}
                      value={row.name}
                      onChange={(e) =>
                        setVariantRows((rows) =>
                          rows.map((r, i) => (i === index ? { ...r, name: e.target.value } : r)),
                        )
                      }
                    />
                  </label>
                  <label>
                    Opening stock
                    <input
                      aria-label={`Variant ${index + 1} opening stock`}
                      type="number"
                      min="0"
                      step="0.001"
                      value={row.stock}
                      onChange={(e) =>
                        setVariantRows((rows) =>
                          rows.map((r, i) => (i === index ? { ...r, stock: e.target.value } : r)),
                        )
                      }
                    />
                  </label>
                  <label>
                    Minimum stock
                    <input
                      aria-label={`Variant ${index + 1} minimum stock`}
                      type="number"
                      min="0"
                      step="0.001"
                      value={row.minimum}
                      onChange={(e) =>
                        setVariantRows((rows) =>
                          rows.map((r, i) => (i === index ? { ...r, minimum: e.target.value } : r)),
                        )
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="secondary"
                    aria-label={`Remove variant ${index + 1}`}
                    disabled={variantRows.length <= 2}
                    onClick={() => setVariantRows((rows) => rows.filter((_, i) => i !== index))}
                  >
                    <Icon name="close" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="secondary"
                onClick={() => setVariantRows((rows) => [...rows, blankVariant()])}
              >
                <Icon name="add" /> Add variant
              </button>
            </fieldset>
          )}
          <label>
            How it is priced
            <select
              aria-label="How it is priced"
              value={pricing === 'ranges' ? 'ranges' : 'packs'}
              onChange={(e) => setPricing(e.target.value === 'ranges' ? 'ranges' : 'packs')}
            >
              <option value="packs">One price, with pack prices if needed</option>
              <option value="ranges">Price by quantity range (e.g. 1–25, 26–100, 101+)</option>
            </select>
          </label>
          {pricing === 'ranges' ? (
            <PriceTiersField value={tiers} onChange={setTiers} basePrice={kobo(priceText)} />
          ) : (
            <PackPricesField value={packs} onChange={setPacks} unitPrice={kobo(priceText)} />
          )}
          {withVariants ? (
            <details className="item-section">
              <summary>
                <strong>Pricing Templates</strong>
                <small>
                  {named.some((r) => r.key)
                    ? named
                        .map((r) => r.key)
                        .filter(Boolean)
                        .join(', ')
                    : 'No formula names'}
                </small>
              </summary>
              <p className="muted">{sectionHelp}</p>
              {named.length ? (
                variantRows.map((row, index) =>
                  row.name.trim() ? (
                    <FormulaNameField
                      key={index}
                      label={`${row.name.trim()} formula name`}
                      itemName={`${name} ${row.name}`}
                      value={row.key}
                      onChange={(key) =>
                        setVariantRows((rows) => rows.map((r, i) => (i === index ? { ...r, key } : r)))
                      }
                      services={services}
                      taken={variantRows
                        .filter((r, i) => i !== index && r.name.trim() && r.key)
                        .map((r) => r.key)}
                    />
                  ) : null,
                )
              ) : (
                <p className="muted">Name the variants first: each has its own formula name.</p>
              )}
            </details>
          ) : (
            <FormulaNameSection
              itemName={name}
              value={formulaName}
              onChange={setFormulaName}
              services={services}
            />
          )}
          <details className="add-product-look">
            <summary>Icon, category{withVariants ? '' : ', code'} &amp; tags (optional)</summary>
            <div className="item-look">
              <ItemLookFields
                look={look}
                onChange={setLook}
                services={services}
                name={name}
                showCode={!withVariants}
                onError={setError}
                tagText={tagText}
                setTagText={setTagText}
              />
            </div>
          </details>
          <button type="submit">
            <Icon name="save" /> {busy ? 'Saving...' : 'Save product'}
          </button>
        </fieldset>
      </form>
    </Modal>
  );
}
