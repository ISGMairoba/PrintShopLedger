import { money } from './domain.mjs';
import { currency, useAmountsHidden } from './screen-money';
import { baseService } from './branches.mjs';
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import VariantTools from './VariantTools';
import Modal from './Modal';
import DialogActions from './DialogActions';
import PackPricesField, { packDraft, packPricesFrom, type PackDraft } from './PackPricesField';
import PriceTiersField, { tierDraft, tiersFrom, type TierDraft } from './PriceTiersField';
import Icon from './Icon';
import CurrencyInput from './CurrencyInput';
import { useFeedbackMessage } from './Feedback';
import { useBusinessOptions } from './BusinessOptionsContext';
import { useWords } from './Words';
import { editableProducts, productEditEvents } from './product-edit.mjs';
import { addVariantEvents, variantBase, variantEditEvents, variantGroupOf } from './variants.mjs';
import type { FieldEvent, Ledger, MaterialEvent, Service, ServiceEvent } from './types';
import ItemLookFields, { codeTaken, type ItemLook } from './ItemLookFields';
import { cleanCode, cleanTags, displayEvent } from './item-fields.mjs';
import {
  costFields,
  costMethodLabels,
  costPriceFromFields,
  materialCostFields,
  sameCosting,
  costingFromFields,
  itemCostParts,
  materialCostSource,
  ownBasis,
} from './item-cost.mjs';
import FormulaNameSection from './FormulaName';
import MaterialCostField from './MaterialCostField';
import { seeOnly, useMoneyRights } from './MoneyRights';
import { formulaNameProblem, withFormulaName } from './formula-names.mjs';

/**
 * Edit a product or service in one place: its name (and its stock item's name with it), price
 * and minimum stock. Stock levels change only through the stock actions (Add stock, Set quantity).
 */
export default function ProductEditor({
  ledger,
  actor,
  busy,
  initialServiceId = '',
  templates = [],
  editBlock = () => '',
  onSave,
  onClose,
}: {
  ledger: Ledger;
  actor: { id: string; label: string };
  busy: boolean;
  initialServiceId?: string;
  /** Why this person can't change an item here ('' when they can). */
  editBlock?: (service: Service) => string;
  /** Every pricing template (each branch's too), to say which use an item's formula name. */
  templates?: { name: string; archived?: boolean }[];
  onSave: (events: (MaterialEvent | ServiceEvent | FieldEvent)[]) => Promise<void>;
  onClose: () => void;
}) {
  const { w } = useWords();
  // Costs show only to the ranks who may see them (Business Settings → Pricing templates).
  const hiddenAmounts = useAmountsHidden();
  const rights = useMoneyRights();
  const canSeeCosts = rights.seeCosts && !hiddenAmounts;
  const canEditCosts = canSeeCosts && rights.editCosts;
  const formId = useId();
  const { materialUnits } = useBusinessOptions();
  const products = useMemo(() => editableProducts(ledger), [ledger]);
  const [query, setQuery] = useState('');
  type Fields = {
    serviceId: string;
    name: string;
    price: string;
    renameStock: boolean;
    unit: string;
    minimum: string;
    mode: 'none' | 'add' | 'set';
    quantity: string;
    reason: string;
    packs: PackDraft;
    tiers: TierDraft;
    pricing: 'single' | 'packs' | 'ranges';
    /** The stock item's cost price per unit (₦), and the item's own cost on top of it (₦). */
    costPrice: { amount: string; per: string };
    ownCost: string;
    /** How many units the additional cost is for, kept exactly (audit C3). */
    ownPer: string;
    /** Its formula name (Pricing Templates section), separate from the cost. */
    formulaName: string;
    look: ItemLook;
    tagText: string;
  };
  const fieldsFor = (id: string): Fields => {
    const found = products.find((x) => x.service.id === id);
    // Edit the business's own prices (a branch's prices are set on the Services page).
    const p = found ? { ...found, service: baseService(found.service) } : undefined;
    return {
      serviceId: p ? id : '',
      // A variant shows the product's name: renaming it renames every variant.
      name: p ? variantBase(p.service) : '',
      price: p ? (p.service.price / 100).toFixed(2) : '',
      // Rename the stock item along with it when they share a name and nothing else uses it.
      renameStock: !!p?.material && p.material.name === p.service.description && !p.sharedWith.length,
      unit: p?.material?.measurementUnit ?? '',
      minimum: String(p?.material?.minimumStock ?? 0),
      mode: 'none',
      quantity: '',
      reason: '',
      packs: packDraft(p?.service.packPrices),
      tiers: tierDraft(p?.service.priceTiers),
      pricing: p?.service.priceTiers?.length ? 'ranges' : p?.service.packPrices?.length ? 'packs' : 'single',
      costPrice: materialCostFields(p?.material?.costPrice),
      formulaName: p?.service.costing?.key ?? '',
      // Only an own-part cost is shown here; a whole cost (set before 26 Dec) is changed on Services.
      ...(() => {
        const f = p && ownBasis(p.service.costing) ? costFields(p.service.costing) : { amount: '', per: '1' };
        return { ownCost: f.amount, ownPer: f.per };
      })(),
      look: {
        icon: p?.service.icon ?? '',
        category: p?.service.category ?? '',
        code: p?.service.code ?? '',
        tags: p?.service.tags ?? [],
        minQuantity: p?.service.minQuantity ? String(p.service.minQuantity) : '',
      },
      tagText: '',
    };
  };
  const [f, setF] = useState<Fields>(() => fieldsFor(initialServiceId));
  const [error, setError] = useFeedbackMessage('error');
  const [done, setDone] = useState('');
  const set = (patch: Partial<Fields>) => setF((x) => ({ ...x, ...patch }));
  const { serviceId, name, price, renameStock, unit, minimum, packs, tiers, pricing } = f;
  const chosen = products.find((p) => p.service.id === serviceId) ?? null;
  const group = chosen ? variantGroupOf(ledger, chosen.service) : null;
  const blocked = chosen ? editBlock(chosen.service) : '';
  // After variants change, reload the fields from the updated ledger (names change with them).
  const [reload, setReload] = useState('');
  useEffect(() => {
    if (!reload) return;
    const message = reload;
    setReload('');
    setF(fieldsFor(serviceId));
    setDone(message);
  }, [ledger, reload]);
  const [newVariant, setNewVariant] = useState<{ name: string; stock: string; minimum: string } | null>(null);
  const shown = products.filter((p) =>
    `${p.service.description} ${p.material?.name ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  function pick(id: string) {
    setF(fieldsFor(id));
    setNewVariant(null);
    setError('');
    setDone('');
  }
  // A whole cost set before 26 Dec stays as it is here (Services → Edit → Cost can switch it).
  const wholeCost = !!chosen && !!chosen.service.costing?.amount && !ownBasis(chosen.service.costing);
  /** The item's costing: its cost as typed here (else as it is), and its formula name, each on its own. */
  const costingFrom = () => {
    if (!chosen) return undefined;
    const was = chosen.service.costing;
    // Someone who can't see costs, a whole cost and a variant's cost: left exactly as they are.
    const cost =
      !canEditCosts || wholeCost || group
        ? was
        : costingFromFields(
            { amount: f.ownCost.trim(), per: f.ownPer },
            // Kept exactly as typed: ₦5,000 for 1,500 stays ₦5,000 for 1,500 (audit C3).
            { basis: 'own', unit: was?.unit },
          );
    const costing = withFormulaName(cost, f.formulaName);
    return sameCosting(costing, was) ? undefined : costing;
  };
  const changes = () => ({
    name,
    price: money(price || '0'),
    ...(chosen?.material && !group && canEditCosts
      ? { costPrice: costPriceFromFields(f.costPrice, chosen.material.costPrice) }
      : {}),
    ...(costingFrom() !== undefined ? { costing: costingFrom() } : {}),
    renameStock,
    ...(unit ? { unit } : {}),
    minimumStock: minimum === '' ? 0 : Number(minimum),
    stock: { mode: 'none' as const, quantity: 0, reason: '' },
    packPrices: pricing === 'packs' ? packPricesFrom(packs) : [],
    priceTiers: pricing === 'ranges' ? tiersFrom(tiers) : [],
  });
  let preview: string[] = [],
    problem = '';
  if (chosen)
    try {
      const nameProblem = formulaNameProblem(f.formulaName, {
        services: ledger.services,
        templates,
        ownId: chosen.service.id,
        was: chosen.service.costing?.key,
      });
      if (nameProblem) throw Error(nameProblem);
      preview = (group ? variantEditEvents : productEditEvents)(
        ledger,
        chosen.service.id,
        changes(),
        actor,
      ).summary;
    } catch (cause) {
      problem = cause instanceof Error ? cause.message : String(cause);
    }
  // Icon, category, code & tags (not for products with variants: Icon, category, code & tags on each).
  const lookTags = () => (f.tagText.trim() ? cleanTags([...f.look.tags, f.tagText]) : f.look.tags);
  const lookChanged = () =>
    !!chosen &&
    !group &&
    (f.look.icon !== (chosen.service.icon ?? '') ||
      f.look.category.trim() !== (chosen.service.category ?? '') ||
      f.look.code.trim() !== (chosen.service.code ?? '') ||
      JSON.stringify(lookTags()) !== JSON.stringify(chosen.service.tags ?? []) ||
      (f.look.minQuantity ?? '') !== (chosen.service.minQuantity ? String(chosen.service.minQuantity) : ''));
  const lookEvent = (version: number): FieldEvent[] => {
    if (!chosen || !lookChanged()) return [];
    if (codeTaken(ledger.services, f.look.code, chosen.service.id))
      throw Error(`Another item already has the code ${f.look.code.trim()}.`);
    return [
      displayEvent(
        { id: chosen.service.id, version },
        {
          icon: f.look.icon,
          category: f.look.category,
          tags: lookTags(),
          minQuantity: f.look.minQuantity ?? '',
          code: cleanCode(f.look.code),
        },
        actor,
      ) as FieldEvent,
    ];
  };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!chosen || busy || blocked) return;
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const editAnother = submitter instanceof HTMLButtonElement && submitter.value === 'edit-another';
    try {
      const { events, summary } = (() => {
        try {
          return (group ? variantEditEvents : productEditEvents)(ledger, chosen.service.id, changes(), actor);
        } catch (cause) {
          // Only the look changed: save just that.
          if (cause instanceof Error && cause.message === 'Nothing has changed.' && lookChanged())
            return { events: [], summary: ['Change the icon, category, code or tags'] };
          throw cause;
        }
      })();
      const updated = events.some((e) => e.kind === 'service.updated' && e.data.id === chosen.service.id);
      await onSave([...events, ...lookEvent(updated ? chosen.service.version + 1 : chosen.service.version)]);
      if (editAnother) {
        pick('');
        setQuery('');
        setDone(`Saved: ${summary.join('; ')}.`);
      } else onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }
  async function saveVariant(e: FormEvent) {
    e.preventDefault();
    if (!group || !newVariant || busy) return;
    try {
      await onSave(
        addVariantEvents(
          ledger,
          group.id,
          { name: newVariant.name, stock: newVariant.stock, minimum: newVariant.minimum },
          actor,
        ),
      );
      setNewVariant(null);
      setError('');
      setDone(`Added ${newVariant.name.trim()} to ${group.name}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }
  const m = chosen?.material;
  const stockSource =
    m && chosen
      ? materialCostSource(
          {
            materials: [
              { ...m, costPrice: undefined, ownCostOnly: m.ownCostOnly || typeof m.costPrice === 'number' },
            ],
            services: ledger.services,
          },
          m.id,
          chosen.service.id,
        )
      : null;
  // The cost as the form stands (item-cost.mjs): material cost only, material + additional, or fixed.
  const costSummary = (() => {
    if (!chosen) return '';
    if (wholeCost) {
      const parts = itemCostParts(ledger, chosen.service);
      return `${costMethodLabels.total}: ${parts.total === null ? 'unknown' : currency(Math.round(parts.total))}`;
    }
    const price = (text: string) => {
      try {
        return text.trim() ? money(text) : null;
      } catch {
        return null;
      }
    };
    // The stock item's own cost as typed, else what it borrows (existing items only), never from itself.
    const typedStock = (() => {
      try {
        return m ? costPriceFromFields(f.costPrice, m.costPrice) : null;
      } catch {
        return null;
      }
    })();
    const borrowed = m && !f.costPrice.amount.trim() ? stockSource : null;
    const stock = typedStock ?? borrowed?.kobo ?? null;
    const ownTotal = price(f.ownCost);
    const own = ownTotal === null ? null : ownTotal / (Number(f.ownPer) || 1);
    const label = costMethodLabels[own === null ? (m ? 'material' : 'total') : 'own'];
    if (m && stock === null) return `${label}: unknown (the stock item has no cost price)`;
    if (!m && own === null) return `${label}: unknown`;
    const total = (stock ?? 0) + (own ?? 0);
    return `${label}: ${currency(Math.round(total))}${
      stock !== null && own !== null ? ` (${currency(Math.round(stock))} + ${currency(Math.round(own))})` : ''
    }`;
  })();
  const wholeCostHelp =
    'This item has a whole cost set before. Change it on Services → Edit → Cost, where you can switch it to on top of its stock item.';
  return (
    <Modal
      title={w('Edit product')}
      wide
      busy={busy}
      onClose={onClose}
      footer={
        chosen && (
          <DialogActions
            form={formId}
            busy={busy}
            disabled={!!blocked || (!!problem && !(problem === 'Nothing has changed.' && lookChanged()))}
            onCancel={onClose}
            extra={
              <button
                type="submit"
                form={formId}
                className="secondary"
                value="edit-another"
                disabled={
                  busy || !!blocked || (!!problem && !(problem === 'Nothing has changed.' && lookChanged()))
                }
              >
                {w('Save and edit another')}
              </button>
            }
          >
            Save changes
          </DialogActions>
        )
      }
    >
      {done && (
        <p className="notice" role="status">
          {done}
        </p>
      )}
      {(blocked || error) && (
        <p className="notice" role="alert">
          {blocked || error}
        </p>
      )}
      {!chosen ? (
        <>
          <p className="muted">
            {w(
              'Choose a product or service. You can rename it and its stock item together, change the price and update the stock.',
            )}
          </p>
          <input
            aria-label={w('Search products')}
            placeholder={w('Search products and services')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <ul className="product-pick" aria-label={w('Products')}>
            {shown.map((p) => (
              <li key={p.service.id}>
                <button type="button" className="secondary" onClick={() => pick(p.service.id)}>
                  <span>
                    <strong>{p.service.description}</strong>
                    <small>
                      {p.material
                        ? `${p.material.available} ${p.material.measurementUnit} in stock`
                        : w('No stock item')}
                      {p.service.private ? ' · Private' : ''}
                    </small>
                  </span>
                  <span>{p.service.private ? '—' : currency(p.service.price)}</span>
                </button>
              </li>
            ))}
            {!shown.length && <li className="muted">{w('No matching products.')}</li>}
          </ul>
        </>
      ) : (
        <>
          {group && (
            <div className="notice" role="note">
              <strong>
                {group.name} comes in {group.members.length} variants.
              </strong>{' '}
              Name, unit, price and pack prices apply to all of them; stock is kept for each one.
              <div className="variant-chips" role="group" aria-label="Variants">
                {group.members.map(({ service, material }) => (
                  <button
                    type="button"
                    key={service.id}
                    className="secondary"
                    aria-pressed={service.id === chosen.service.id}
                    onClick={() => pick(service.id)}
                  >
                    {service.variantName}
                    {material ? ` · ${material.available}` : ''}
                  </button>
                ))}
                <button
                  type="button"
                  className="secondary"
                  disabled={!rights.editPrices}
                  aria-expanded={!!newVariant}
                  onClick={() => setNewVariant(newVariant ? null : { name: '', stock: '', minimum: '' })}
                >
                  <Icon name="add" /> Add variant
                </button>
              </div>
            </div>
          )}
          <VariantTools
            key={chosen.service.id + (group?.id ?? '')}
            ledger={ledger}
            service={chosen.service}
            group={group}
            busy={busy}
            actor={actor}
            onSave={onSave}
            onDone={(message) => {
              setError('');
              setReload(message);
            }}
            onError={setError}
          />
          {group && newVariant && (
            <form className="variant-rows" onSubmit={saveVariant} aria-label="New variant">
              <p className="muted">
                The new variant gets {group.name}'s price and pack prices, with its own stock.
              </p>
              <div className="variant-row">
                <label>
                  Variant name
                  <input
                    aria-label="New variant name"
                    required
                    maxLength={60}
                    placeholder="e.g. Green"
                    value={newVariant.name}
                    onChange={(e) => setNewVariant({ ...newVariant, name: e.target.value })}
                  />
                </label>
                <label>
                  Opening stock
                  <input
                    aria-label="New variant opening stock"
                    type="number"
                    min="0"
                    step="0.001"
                    value={newVariant.stock}
                    onChange={(e) => setNewVariant({ ...newVariant, stock: e.target.value })}
                  />
                </label>
                <label>
                  Minimum stock
                  <input
                    aria-label="New variant minimum stock"
                    type="number"
                    min="0"
                    step="0.001"
                    value={newVariant.minimum}
                    onChange={(e) => setNewVariant({ ...newVariant, minimum: e.target.value })}
                  />
                </label>
                <button type="submit" disabled={busy}>
                  <Icon name="save" /> Add
                </button>
              </div>
            </form>
          )}
          <form id={formId} onSubmit={submit}>
            <fieldset disabled={busy}>
              <div className="form-grid">
                <label>
                  {group ? 'Product name' : 'Name'}
                  <input
                    aria-label="Name"
                    value={name}
                    maxLength={160}
                    required
                    onChange={(e) => set({ name: e.target.value })}
                  />
                </label>
                {!chosen.service.private && (
                  <label>
                    Price (₦)
                    <CurrencyInput
                      aria-label="Price"
                      readOnly={!rights.editPrices}
                      value={price}
                      onValueChange={(value) => set({ price: value })}
                      required
                    />
                  </label>
                )}
                {chosen.material && (
                  <label>
                    {group ? 'Unit (all variants)' : 'Unit'}
                    <select aria-label="Unit" value={unit} onChange={(e) => set({ unit: e.target.value })}>
                      {[...new Set([chosen.material.measurementUnit, ...materialUnits])].map((u) => (
                        <option key={u}>{u}</option>
                      ))}
                    </select>
                    {!group && chosen.sharedWith.length > 0 && unit !== chosen.material.measurementUnit && (
                      <small>Also changes the unit for the other items using this stock item.</small>
                    )}
                  </label>
                )}
              </div>
              {!chosen.service.private && !chosen.service.customPrice && (
                <label>
                  {group ? 'How it is priced (all variants)' : 'How it is priced'}
                  <select
                    aria-label="How it is priced"
                    disabled={!rights.editPrices}
                    value={pricing}
                    onChange={(e) => set({ pricing: e.target.value as Fields['pricing'] })}
                  >
                    <option value="single">One price per item</option>
                    {!chosen.material?.requireSize && <option value="packs">Pack prices</option>}
                    <option value="ranges">Price by quantity range</option>
                  </select>
                </label>
              )}
              {!rights.editPrices && <p className="muted">{seeOnly.prices}</p>}
              <fieldset className="money-fields" disabled={!rights.editPrices}>
                {!chosen.service.private && !chosen.service.customPrice && pricing === 'ranges' && (
                  <PriceTiersField
                    value={tiers}
                    onChange={(next) => set({ tiers: next })}
                    basePrice={(() => {
                      try {
                        return money(price || '0');
                      } catch {
                        return null;
                      }
                    })()}
                  />
                )}
                {!chosen.service.private && !chosen.material?.requireSize && pricing === 'packs' && (
                  <PackPricesField
                    value={packs}
                    onChange={(next) => set({ packs: next })}
                    unitPrice={(() => {
                      try {
                        return money(price || '0');
                      } catch {
                        return null;
                      }
                    })()}
                    unit={unit || 'piece'}
                  />
                )}
              </fieldset>
              {m ? (
                // The stock item's own settings stay open, as before; the new sections start closed.
                <details className="item-section" open>
                  <summary>
                    <strong>
                      {group ? `Stock of ${chosen.service.variantName}` : `${w('Stock item')}: ${m.name}`}
                    </strong>
                    <small>
                      {m.available} {m.measurementUnit} in stock · minimum {minimum || 0}
                    </small>
                  </summary>
                  <p className="muted">
                    {m.available} {m.measurementUnit} in stock now
                    {chosen.sharedWith.length > 0 &&
                      ` · also used by ${chosen.sharedWith.map((s) => s.description).join(', ')}`}
                  </p>
                  {!group && (
                    <label className="check-label">
                      <input
                        type="checkbox"
                        checked={renameStock}
                        onChange={(e) => set({ renameStock: e.target.checked })}
                      />
                      {w('Rename the stock item to the same name')}
                    </label>
                  )}
                  {renameStock && chosen.sharedWith.length > 0 && (
                    <p className="notice notice-warning">
                      {w('This stock item is shared. Its new name will show for the other items too.')}
                    </p>
                  )}
                  <div className="form-grid">
                    <label>
                      Minimum stock
                      <input
                        aria-label="Minimum stock"
                        type="number"
                        min="0"
                        step="0.001"
                        value={minimum}
                        onChange={(e) => set({ minimum: e.target.value })}
                      />
                    </label>
                  </div>
                  <small className="muted">
                    {w(
                      'Stock changes are on the Products page: Add stock, Set quantity and Split on each row.',
                    )}
                  </small>
                </details>
              ) : (
                <p className="muted">{w('This service has no stock item.')}</p>
              )}
              {!group && canSeeCosts && (
                <details className="item-section">
                  <summary>
                    <strong>Cost</strong>
                    <small>{costSummary}</small>
                  </summary>
                  {!canEditCosts && <p className="muted">{seeOnly.costs}</p>}
                  <fieldset className="money-fields" disabled={!canEditCosts}>
                    {m && (
                      <MaterialCostField
                        label={w('Cost price')}
                        unit={m.measurementUnit}
                        amount={f.costPrice.amount}
                        per={f.costPrice.per}
                        onChange={(costPrice) => set({ costPrice })}
                        help={`What ${m.name} costs you${
                          chosen.sharedWith.length > 0
                            ? `; also the cost for ${chosen.sharedWith.length} other item(s)`
                            : ''
                        }.${
                          stockSource?.source === 'borrowed' && !f.costPrice.amount.trim()
                            ? ` It now borrows ${currency(Math.round(stockSource.kobo ?? 0))} from ${stockSource.item}; setting it here gives it its own cost price for good.`
                            : ''
                        }`}
                      />
                    )}
                    {wholeCost ? (
                      <p className="muted">{wholeCostHelp}</p>
                    ) : (
                      <>
                        <label>
                          {m ? 'Extra cost per item (₦, optional)' : 'Cost per item (₦, optional)'}
                          <CurrencyInput
                            aria-label="Item's own cost"
                            value={f.ownCost}
                            onValueChange={(value) => set({ ownCost: value })}
                          />
                          <small>
                            {m
                              ? 'On top of the stock item: packaging, labour, printing…'
                              : 'What one costs you.'}
                          </small>
                        </label>
                        {f.ownCost.trim() && (
                          <label>
                            For how many units
                            <input
                              aria-label="Additional cost for how many units"
                              type="number"
                              min="0.001"
                              step="0.001"
                              value={f.ownPer}
                              onChange={(e) => set({ ownPer: e.target.value })}
                            />
                          </label>
                        )}
                      </>
                    )}
                  </fieldset>
                </details>
              )}
              <FormulaNameSection
                key={chosen.service.id}
                itemName={chosen.service.variantName ? chosen.service.description : name}
                value={f.formulaName}
                onChange={(formulaName) => set({ formulaName })}
                services={ledger.services}
                templates={templates}
                ownId={chosen.service.id}
                was={chosen.service.costing?.key}
                privateItem={!!chosen.service.private}
              />
              {!group && (
                <details className="item-section">
                  <summary>
                    <strong>Look: icon, category, code & tags</strong>
                    <small>
                      {[
                        f.look.icon && 'icon',
                        f.look.category,
                        f.look.code,
                        f.look.tags.length && `${f.look.tags.length} tag(s)`,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'None set'}
                    </small>
                  </summary>
                  <ItemLookFields
                    look={f.look}
                    onChange={(look) => set({ look })}
                    services={ledger.services}
                    serviceId={chosen.service.id}
                    name={name}
                    onError={setError}
                    tagText={f.tagText}
                    setTagText={(tagText) => set({ tagText })}
                  />
                </details>
              )}
              {preview.length > 0 && (
                <div className="notice" role="status">
                  <strong>This will:</strong>
                  <ul>
                    {preview.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}
              {problem && problem !== 'Nothing has changed.' && (
                <p className="danger-text" role="status">
                  {problem}
                </p>
              )}
            </fieldset>
          </form>
        </>
      )}
    </Modal>
  );
}
