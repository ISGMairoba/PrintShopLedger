import FormulaNameSection from './FormulaName';
import MaterialCostField from './MaterialCostField';
import { seeOnly, useMoneyRights } from './MoneyRights';
import { formulaNameProblem, withFormulaName } from './formula-names.mjs';
import { ItemFilterFields, ItemTagButtons, ItemTagRow, useItemFilters } from './ItemFilters';
import { categoryAndTags, passesItemFilters } from './item-filters.mjs';
import ItemLookFields, { blankLook, codeTaken, type ItemLook } from './ItemLookFields';
import { cleanCode, cleanTags, displayEvent } from './item-fields.mjs';
import {
  convertCost,
  costFields,
  costMethod,
  costMethodLabels,
  costPriceFromFields,
  costingFromFields,
  materialCostFields,
  materialCostSource,
  ownBasis,
} from './item-cost.mjs';
import { currency, maskAmounts, useAmountsHidden } from './screen-money';
import ListPricesDialog from './ListPricesDialog';
import { activeLists, listName } from './price-lists.mjs';
import { baseService } from './branches.mjs';
import { itemMaterialEvents } from './item-material.mjs';
import DialogActions from './DialogActions';
import { useFeedbackMessage } from './Feedback';
import CurrencyInput from './CurrencyInput';
import ResponsiveTable from './ResponsiveTable';
import SearchSelect from './SearchSelect';
import { auditCells, auditHeaders } from './AuditColumns';
import Icon from './Icon';
import { packList } from './pack-prices.mjs';
import AddProduct from './AddProduct';
import PackPricesField, { packDraft, packPricesFrom, type PackDraft } from './PackPricesField';
import { tierList } from './price-tiers.mjs';
import PriceTiersField, { tierDraft, tiersFrom, type TierDraft } from './PriceTiersField';
import ToolbarActions, { MenuToggle } from './ToolbarActions';
import { useId, useState, type FormEvent } from 'react';
import Modal from './Modal';
import { shortLabel } from './material-display.mjs';
import { SortHeader, useTableSort } from './TableSort';
import { emptyLedger, money } from './domain.mjs';
import { materialCode } from './material-display.mjs';
import { serviceCode, serviceMatches } from './services.mjs';
import { canonical, consumptionUnit, costRate, hasCost, suggestCostKey } from './pricing-templates.mjs';
import type { FieldEvent, Material, MaterialEvent, Service, ServiceEvent, Step } from './types';
import { ItemSteps } from './StepBuilder';
import { stepsWorkflow } from './workflow-steps.mjs';
import { useWords } from './Words';
import { useBusinessOptions } from './BusinessOptionsContext';
type Props = {
  services: Service[];
  filterScope?: string;
  /** Every pricing template (each branch's too), to say which use an item's formula name. */
  templates?: { name: string; archived?: boolean }[];
  materials: Material[];
  ready: boolean;
  busy: boolean;
  actor: { id: string; label: string };
  onSave: (event: ServiceEvent) => Promise<void>;
  /** Saves several events together (a new product: its stock item, then its service). */
  onSaveMany: (events: (MaterialEvent | ServiceEvent | FieldEvent)[]) => Promise<void>;
  /** Open the product editor ('' to choose a product). */
  onEditProduct?: (serviceId: string) => void;
  /** Branch prices on, and this device works in a branch other than the main one. */
  branchPrice?: {
    branchName: string;
    set: (serviceId: string, price: number | null) => Promise<void>;
    /** The branch's own list prices (Wholesale…) for an item it prices itself. */
    setLists?: (serviceId: string, listPrices: Record<string, unknown>) => Promise<void>;
  };
  /**
   * General Manager and Developer: the branches that sell only chosen items, and saving which of
   * them sell an item. current: this device's branch.
   */
  /**
   * Why this person can't change an item here (empty when they can): plans/branch-services.md.
   * ownerName: the branch an item belongs to, for its badge.
   */
  owners?: {
    block: (item: Service) => string;
    ownerName: (item: Service) => string;
    /** General Manager / Developer: make an item shared (null) or give it to a branch, with a reason. */
    give?: {
      branches: { id: string; name: string }[];
      set: (serviceId: string, branch: string | null, reason: string) => Promise<void>;
    };
  };
  soldAt?: {
    branches: { id: string; name: string }[];
    locationsFor: (item: Service) => string[];
    current: string;
    set: (serviceId: string, branchIds: string[]) => Promise<void>;
  };
};
const ownerHelp =
  "A shared item is changed from the main branch or by the General Manager. A branch's own item is " +
  'changed and sold only at that branch (and branches whose catalogue comes from it).';
const timestamp = (value: string) => new Date(value).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' });
/** The material select's value for a choice of materials. */
const methodHelp = {
  material: 'follows the material’s cost',
  own: 'the material’s cost plus what this item adds (printing, labour, ink…)',
  total: 'one whole cost you set; it does not follow any price',
} as const;
const materialCostHelp = (borrowed: string, shared: number) =>
  `${borrowed}Setting it here gives the material its own cost price, which it then always uses.${
    shared ? ` It is also the cost for ${shared} other item(s) using this material.` : ''
  }`;
const CHOICE = '__choice';
const CREATE = '__create_material';
type StockDraft = {
  id?: string;
  name: string;
  unit: string;
  minimum: string;
  requireSize: boolean;
  mode: 'none' | 'add' | 'set';
  quantity: string;
  reason: string;
  /** The material's own cost price in kobo (undefined: unchanged; null: cleared). */
  costPrice?: number | null;
};

export default function ServicesPage({
  services,
  materials,
  ready,
  busy,
  actor,
  onSave,
  onSaveMany,
  onEditProduct,
  branchPrice,
  soldAt,
  owners,
  filterScope = '',
  templates = [],
}: Props) {
  const [priceHere, setPriceHere] = useState<Service | null>(null);
  const [listsFor, setListsFor] = useState<Service | null>(null);
  const [whereSold, setWhereSold] = useState<Service | null>(null);
  const [ownerOf, setOwnerOf] = useState<Service | null>(null),
    [ownerPick, setOwnerPick] = useState(''),
    [ownerReason, setOwnerReason] = useState('');
  const [soldPicks, setSoldPicks] = useState<string[]>([]);
  const chosenHere = soldAt?.branches.some((b) => b.id === soldAt.current) ?? false;
  const [branchPriceText, setBranchPriceText] = useState('');
  const formId = useId();
  const { w } = useWords();
  const units = useBusinessOptions().materialUnits;
  const [product, setProduct] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('active');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const itemFilters = useItemFilters('services', filterScope, services, ready);
  const [audit, setAudit] = useState(false);
  const [editor, setEditor] = useState<Service | 'new' | null>(null);
  const [confirmation, setConfirmation] = useState<Service | null>(null);
  const [error, setError] = useFeedbackMessage('error');
  const editing = editor && editor !== 'new' ? editor : null;
  // Duplicate: a new item filled in from another (its name, price, materials, steps and settings).
  const [copyOf, setCopyOf] = useState<Service | null>(null);
  /** What the form starts from: the item being edited, or the one being copied. */
  const source = editing ?? (editor === 'new' ? copyOf : null);
  const [privateItem, setPrivateItem] = useState(false);
  // Formula name (Pricing Templates section), separate from the cost.
  const [costKey, setCostKey] = useState('');
  // Cost (item-cost.mjs): the amount, per how many units, and whether it is on top of the material.
  const [costText, setCostText] = useState('');
  const [costPerText, setCostPerText] = useState('1');
  // How the item is costed (item-cost.mjs): material cost only, material + additional, or fixed total.
  const [method, setMethod] = useState<'material' | 'own' | 'total'>('total');
  // A new item's method follows its material until someone picks one.
  const [methodTouched, setMethodTouched] = useState(false);
  // A change of method that moves the estimated cost must be confirmed (audit C1).
  const [costChange, setCostChange] = useState<ReturnType<typeof convertCost> | null>(null);
  // The cost as entered (or saved), which a change of method converts from.
  const [costBase, setCostBase] = useState<{
    method: 'material' | 'own' | 'total';
    amount: string;
    per: string;
  }>({ method: 'total', amount: '', per: '1' });
  const [costChangeOk, setCostChangeOk] = useState(false);
  // The material's own cost price, as typed: an amount for a quantity; '' = none of its own.
  const [materialCostTyped, setMaterialCostTyped] = useState({ amount: '', per: '1' });
  // Costs show only to the ranks who may see them (Business Settings → Pricing templates).
  const hiddenAmounts = useAmountsHidden();
  const rights = useMoneyRights();
  const canSeeCosts = rights.seeCosts && !hiddenAmounts;
  const canEditCosts = canSeeCosts && rights.editCosts;
  // Icon, category, code and tags, saved with the item.
  const [look, setLook] = useState<ItemLook>(blankLook());
  const [tagText, setTagText] = useState('');
  // Stock & materials opens by itself when a new material or a choice of materials needs details.
  const [stockOpen, setStockOpen] = useState(false);
  const [packs, setPacks] = useState<PackDraft>([]);
  const [tiers, setTiers] = useState<TierDraft>([]);
  // How the service is priced: one price, packs, quantity ranges, or entered at each sale.
  const [pricing, setPricing] = useState<'single' | 'packs' | 'ranges' | 'custom'>('single');
  // Material: '' = none, a material id = one fixed material, CHOICE = a choice of materials.
  const [materialValue, setMaterialValue] = useState('');
  const [itemName, setItemName] = useState('');
  const [stockDraft, setStockDraft] = useState<StockDraft | null>(null);
  const [choiceIds, setChoiceIds] = useState<string[]>([]);
  // The list stays open while ticking; it starts closed only when the item already has choices.
  const [choicesOpen, setChoicesOpen] = useState(true);
  const [confirmStage, setConfirmStage] = useState('Printing');
  // Materials in production: added materials, their cost covered, material per item.
  const [extraMaterials, setExtraMaterials] = useState(false);
  const [leaveAt, setLeaveAt] = useState<'' | 'checkout' | 'production'>('');
  const [costCovered, setCostCovered] = useState(false);
  const [perItemText, setPerItemText] = useState('1');
  const [steps, setSteps] = useState<Step[] | undefined>(undefined);
  const { jobStages } = useBusinessOptions();
  const { stage } = useWords();
  const confirmStages = (steps ? stepsWorkflow(steps).stages : jobStages).filter((s) => s !== 'Collected');
  const defaultConfirmStage = confirmStages.includes('Printing')
    ? 'Printing'
    : (confirmStages[confirmStages.length - 2] ?? confirmStages[0] ?? 'Printing');
  /** Enough of the ledger to check new items before saving. */
  const ledgerFor = () => ({ ...emptyLedger(), services, materials });
  const [priceText, setPriceText] = useState('');
  const kobo = (text: string) => {
    try {
      return money(text || '0');
    } catch {
      return null;
    }
  };
  const openEditor = (target: Service | 'new') => {
    // Edit the business's own prices (a branch's prices are set with Price here).
    const s = target === 'new' ? null : baseService(target);
    setItemName(s?.description ?? '');
    setPacks(packDraft(s?.packPrices));
    setTiers(tierDraft(s?.priceTiers));
    setPricing(
      s?.customPrice
        ? 'custom'
        : s?.priceTiers?.length
          ? 'ranges'
          : s?.packPrices?.length
            ? 'packs'
            : 'single',
    );
    setPriceText(s ? (s.price / 100).toFixed(2) : '');
    setPrivateItem(!!s?.private);
    setCostKey(s?.costing?.key ?? '');
    setCostText(hasCost(s?.costing) ? (s!.costing!.amount! / 100).toFixed(2) : '');
    setCostPerText(String(s?.costing?.per ?? 1));
    // An item's method is read from what is stored; a new one starts as Fixed total cost until it
    // gets a material (then Material cost only). Owner's decision 1, 26 Dec.
    setMethod(s ? costMethod(s) : 'total');
    // An item with no cost and no material has no method yet: it follows the material it is given.
    setMethodTouched(!!s && (hasCost(s.costing) || !!s.materialId || !!s.materialOptions?.length));
    setCostBase({
      method: s ? costMethod(s) : 'total',
      amount: hasCost(s?.costing) ? (s!.costing!.amount! / 100).toFixed(2) : '',
      per: String(s?.costing?.per ?? 1),
    });
    setCostChange(null);
    setCostChangeOk(false);
    {
      const m = s?.materialId ? materials.find((x) => x.id === s.materialId) : null;
      setMaterialCostTyped(materialCostFields(m?.costPrice));
    }
    setLook({
      icon: s?.icon ?? '',
      category: s?.category ?? '',
      code: s?.code ?? '',
      tags: s?.tags ?? [],
      minQuantity: s?.minQuantity ? String(s.minQuantity) : '',
    });
    setTagText('');
    setStockOpen(false);
    setMaterialValue(s?.materialOptions?.length ? CHOICE : (s?.materialId ?? ''));
    setChoiceIds(s?.materialOptions ?? []);
    setChoicesOpen(!s?.materialOptions?.length);
    setConfirmStage(s?.confirmStage ?? defaultConfirmStage);
    setExtraMaterials(!!s?.production?.extraMaterials);
    setLeaveAt(s?.production?.materialsAt ?? '');
    setCostCovered(!!s?.production?.costCovered);
    setPerItemText(String(s?.production?.perItem ?? 1));
    setSteps(s?.production?.steps);
    setStockDraft(null);
    setCopyOf(null);
    setEditor(target);
  };
  /** Open a new item filled in from another: change what differs and save it as a new item. */
  const duplicate = (service: Service) => {
    openEditor(service);
    // A code belongs to one item: the copy starts without one.
    setLook((l) => ({ ...l, code: '' }));
    const name = `${baseService(service).description} (copy)`;
    setItemName(name);
    // A cost name is unique: the copy gets its own.
    if (service.costing?.key) setCostKey(suggestCostKey(name, services));
    // The copy starts with its own new base material, set up like the original's (owner, 26 Nov):
    // choose the original's material in Base material to share it instead.
    const original = !service.materialOptions?.length && materials.find((m) => m.id === service.materialId);
    if (original) {
      setMaterialValue(CREATE);
      setStockDraft({
        name: '',
        unit: original.measurementUnit,
        minimum: String(original.minimumStock ?? 0),
        requireSize: !!original.requireSize,
        mode: 'none',
        quantity: '0',
        reason: '',
      });
    }
    setCopyOf(service);
    setEditor('new');
  };
  const linkedMaterial = materials.find((m) => m.id === materialValue);
  const sharedMaterialUsers = linkedMaterial
    ? services.filter(
        (s) =>
          !s.archived &&
          s.id !== editing?.id &&
          (s.materialId === linkedMaterial.id || s.materialOptions?.includes(linkedMaterial.id)),
      )
    : [];
  function chooseMaterial(value: string) {
    setMaterialValue(value);
    // Until a method is picked, a new item follows its material. Taking the material off an item keeps
    // its estimated cost, as a fixed total.
    if (!methodTouched) {
      const next = value ? ('material' as const) : ('total' as const);
      setMethod(next);
      setCostBase({ method: next, amount: '', per: '1' });
    } else if (!value) takeMaterialOff();
    {
      const m = materials.find((x) => x.id === value);
      setMaterialCostTyped(materialCostFields(m?.costPrice));
    }
    if (value === CREATE || value === CHOICE) setStockOpen(true);
    setStockDraft(
      value === CREATE
        ? {
            name: itemName.slice(0, 160),
            unit: units.includes('piece') ? 'piece' : (units[0] ?? ''),
            minimum: '0',
            requireSize: false,
            mode: 'none',
            quantity: '0',
            reason: '',
          }
        : null,
    );
  }
  const activeMaterials = materials.filter((item) => !item.archived);
  const options = materials.filter((item) => !item.archived || item.id === editing?.materialId);
  const sorting = useTableSort<Service>('description');
  const visible = sorting.sortRows(
    services.filter(
      (item) =>
        (filter === 'all' || item.archived === (filter === 'archived')) &&
        passesItemFilters(item, itemFilters.value) &&
        (serviceMatches(item, materials, services, query) ||
          (!!query.trim() && categoryAndTags(item).toLowerCase().includes(query.trim().toLowerCase()))),
    ),
    {
      id: (item) => serviceCode(item.id, services),
      description: (item) => item.description,
      material: (item) =>
        item.materialOptions?.length
          ? 'Choice'
          : item.materialId === null
            ? 'No material'
            : materials.find((material) => material.id === item.materialId)?.name,
      price: (item) => item.price,
      status: (item) => (item.archived ? 'Archived' : 'Active'),
      createdBy: (item) => item.createdByLabel,
      createdAt: (item) => Date.parse(item.createdAt),
      modifiedBy: (item) => item.modifiedByLabel,
      modifiedAt: (item) => Date.parse(item.modifiedAt),
    },
  );
  async function commit(
    kind: ServiceEvent['kind'],
    values: Omit<ServiceEvent['data'], 'modifiedBy' | 'modifiedByLabel' | 'modifiedAt'>,
  ) {
    setError('');
    try {
      await onSave({
        id: crypto.randomUUID(),
        kind,
        data: {
          ...values,
          modifiedBy: actor.id,
          modifiedByLabel: actor.label,
          modifiedAt: new Date().toISOString(),
        },
      });
      setEditor(null);
      setConfirmation(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save service.');
    }
  }
  // ---- Cost (item-cost.mjs): three methods, chosen on purpose; nothing is guessed (audit C1–C3).
  const realMaterial = !!linkedMaterial && materialValue !== CHOICE && materialValue !== CREATE;
  const materialUnit =
    linkedMaterial?.measurementUnit ?? (materialValue === CREATE ? stockDraft?.unit || 'unit' : 'item');
  const naira = (k: number) => currency(Math.round(k));
  /** The material as the form stands: a new one, or the linked one with the cost price as typed. */
  const formMaterial = (() => {
    if (!realMaterial && materialValue !== CREATE) return null;
    let typed: number | null = null;
    try {
      typed = costPriceFromFields(materialCostTyped, linkedMaterial?.costPrice);
    } catch {
      // Not a price yet.
    }
    const base = realMaterial
      ? linkedMaterial!
      : { id: CREATE, name: stockDraft?.name || `The new ${w('material')}`, ownCostOnly: true };
    return {
      ...base,
      costPrice: typed ?? undefined,
      ownCostOnly: base.ownCostOnly || typeof linkedMaterial?.costPrice === 'number',
    };
  })();
  // Its own cost price, or what an existing material borrows (never from this item).
  const typedMaterialCost = formMaterial
    ? materialCostSource({ materials: [formMaterial], services }, formMaterial.id, editing?.id ?? null)
    : { kobo: null, source: null, item: null };
  const materialCost = typedMaterialCost.kobo;
  const ownPerUnit = (() => {
    const amount = kobo(costText);
    const per = Number(costPerText) || 1;
    return costText.trim() && amount !== null ? amount / per : null;
  })();
  const estimated =
    method === 'total'
      ? ownPerUnit
      : method === 'material'
        ? materialValue === CHOICE
          ? null
          : materialCost
        : materialValue === CHOICE
          ? ownPerUnit
          : materialCost === null
            ? null
            : materialCost + (ownPerUnit ?? 0);
  const materialLine = !formMaterial
    ? ''
    : materialCost === null
      ? `${shortLabel(formMaterial.name)}: cost unknown (no cost price of its own)`
      : typedMaterialCost.source === 'borrowed'
        ? `${shortLabel(formMaterial.name)} ${naira(materialCost)}, borrowed from ${typedMaterialCost.item}`
        : `${shortLabel(formMaterial.name)} ${naira(materialCost)}`;
  const costLine = (() => {
    if (materialValue === CHOICE)
      return method === 'own' && ownPerUnit !== null
        ? `The ${w('material')} used is confirmed in production; its cost is added to this item's ${naira(ownPerUnit)}.`
        : `The ${w('material')} used is confirmed in production; the job's cost follows it.`;
    const per = formMaterial ? ` per ${materialUnit}` : ' per item';
    if (method === 'total')
      return ownPerUnit === null
        ? 'Estimated cost unknown: enter the cost.'
        : `Estimated cost ${naira(ownPerUnit)}${per} (fixed).`;
    if (method === 'material')
      return estimated === null
        ? `${materialLine}. Estimated cost unknown.`
        : `${materialLine} = estimated cost ${naira(estimated)}${per}.`;
    return estimated === null
      ? `${materialLine} + this item ${naira(ownPerUnit ?? 0)}: estimated cost unknown until the ${w('material')} has a cost.`
      : `${materialLine} + this item ${naira(ownPerUnit ?? 0)} = estimated cost ${naira(estimated)}${per}${
          sharedMaterialUsers.length
            ? ` · the ${w('material')}'s cost price is shared with ${sharedMaterialUsers.length} other item(s)`
            : ''
        }.`;
  })();
  /** Change the method without moving the total by accident (convertCost; audit C1). */
  const chooseMethod = (next: 'material' | 'own' | 'total') => {
    setMethodTouched(true);
    setError('');
    if (next === method) return;
    // Changes always start from what was entered, never from an earlier conversion: going back gives
    // the same figures, and going round can't lose the change to confirm.
    if (next === costBase.method) {
      setMethod(next);
      setCostText(costBase.amount);
      setCostPerText(costBase.per);
      setCostChange(null);
      return;
    }
    // A choice of materials has no one material cost: its cost comes when the material is confirmed.
    if (materialValue === CHOICE) {
      setMethod(next);
      setCostChange(null);
      return;
    }
    const amount = costBase.amount.trim() ? kobo(costBase.amount) : null;
    const result = convertCost(
      { materials: formMaterial ? [formMaterial] : [], services },
      {
        id: editing?.id ?? '',
        materialId: formMaterial?.id ?? null,
        costing:
          costBase.method === 'material' || amount === null
            ? null
            : {
                amount,
                per: Number(costBase.per) || 1,
                ...(costBase.method === 'own' ? { basis: 'own' as const } : {}),
              },
      },
      next,
    );
    if (result.error) {
      setError(result.error);
      return;
    }
    const fields = costFields(result.costing);
    setCostText(fields.amount);
    setCostPerText(fields.per);
    setMethod(next);
    setCostChange(result.changesTotal ? result : null);
    setCostChangeOk(false);
  };
  /** A cost typed by hand is what later changes of method start from. */
  function typeCost(amount: string, per: string) {
    setCostText(amount);
    setCostPerText(per);
    setCostChange(null);
    setMethodTouched(true);
    setCostBase({ method, amount, per });
  }
  /** Without its material an item has a fixed total cost: what it cost with it, when that is known. */
  function takeMaterialOff() {
    if (canSeeCosts && !(method === 'own' && materialCost === null)) return chooseMethod('total');
    // The whole cost isn't known: what was entered for the item itself is what is left.
    setMethod('total');
    setCostBase({ method: 'total', amount: costText, per: costPerText });
    setCostChange(null);
  }
  /** What a change of method does to the estimated cost, to confirm. */
  const costChangeText = (() => {
    if (!costChange) return '';
    const { before = null, after = null, difference, dropped } = costChange;
    const show = (k: number | null) => (k === null ? 'unknown' : naira(k));
    const small = difference && Math.abs(difference) < 1;
    return [
      dropped ? `The additional cost of ${naira(dropped)} is removed.` : '',
      small && !dropped
        ? `The estimated cost moves by ${maskAmounts(`₦${(Math.abs(difference) / 100).toFixed(6)}`)} per ${materialUnit}: ${show(before)} has no exact amount this way.`
        : before === after
          ? ''
          : `The estimated cost changes from ${show(before)} to ${show(after)}.`,
      'I want this change.',
    ]
      .filter(Boolean)
      .join(' ');
  })();
  const costSummary = `${costMethodLabels[method]}: ${estimated === null ? 'unknown' : naira(estimated)}`;
  const stockSummary =
    materialValue === CHOICE
      ? `A choice of ${choiceIds.length} ${w('materials')}`
      : materialValue === CREATE
        ? `New ${w('material')}`
        : linkedMaterial
          ? `${shortLabel(linkedMaterial.name)}${extraMaterials ? ` · ${w('materials')} added in production` : ''}`
          : `No ${w('material')}`;
  const stepsSummary = steps
    ? `${steps.length} own step${steps.length === 1 ? '' : 's'}`
    : "The business's usual steps";
  const lookSummary =
    [look.icon && 'icon', look.category, look.code, look.tags.length && `${look.tags.length} tag(s)`]
      .filter(Boolean)
      .join(' · ') || 'None set';
  /** Icon, category, code and tags: saved after the item when they changed. */
  const lookEvents = (id: string): FieldEvent[] => {
    const tags = tagText.trim() ? cleanTags([...look.tags, tagText]) : look.tags;
    const before = {
      icon: editing ? (editing.icon ?? '') : '',
      category: editing ? (editing.category ?? '') : '',
      code: editing ? (editing.code ?? '') : '',
      tags: editing ? (editing.tags ?? []) : [],
      minQuantity: editing?.minQuantity ? String(editing.minQuantity) : '',
    };
    const same =
      look.icon === before.icon &&
      look.category.trim() === before.category &&
      look.code.trim() === before.code &&
      JSON.stringify(tags) === JSON.stringify(before.tags) &&
      (look.minQuantity ?? '') === before.minQuantity;
    if (same) return [];
    if (codeTaken(services, look.code, id))
      throw Error(`Another item already has the code ${look.code.trim()}.`);
    return [
      displayEvent(
        { id, version: editing ? editing.version + 1 : 1 },
        {
          icon: look.icon,
          category: look.category,
          tags,
          minQuantity: look.minQuantity ?? '',
          code: cleanCode(look.code),
        },
        actor,
      ) as FieldEvent,
    ];
  };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    try {
      const price = privateItem ? 0 : money(String(data.get('price')));
      const id = editing?.id ?? crypto.randomUUID();
      if (costChange && !costChangeOk) throw Error('Confirm the change to the estimated cost (Cost).');
      const typedCost = method === 'material' ? '' : costText.trim();
      if (method === 'own' && materialValue !== CHOICE && !formMaterial)
        throw Error(`Material + additional cost needs a ${w('material')}. Choose Fixed total cost.`);
      if (canEditCosts && method === 'total' && materialValue && !typedCost)
        throw Error('Enter the fixed total cost, or choose Material cost only.');
      const key = costKey.trim();
      const problem = formulaNameProblem(key, {
        services,
        templates,
        ownId: editing?.id,
        was: editing?.costing?.key,
      });
      if (problem) throw Error(problem);
      if (privateItem && !key) throw Error('Give it a formula name (Pricing Templates).');
      // The cost and the formula name are separate: either can be there without the other. The amount
      // and quantity are kept exactly as typed (audit C3). Someone who can't see costs leaves them as
      // they are.
      const costing = canEditCosts
        ? withFormulaName(
            costingFromFields(
              { amount: typedCost, per: costPerText },
              {
                unit: String(data.get('costUnit') ?? '').trim() || undefined,
                basis: method === 'own' ? 'own' : undefined,
              },
            ),
            key,
          )
        : // (A copy starts without the cost: they can't give an item one.)
          withFormulaName(editing?.costing, key);
      // The material's own cost price, when it changed here.
      const materialCostPrice =
        canEditCosts && (realMaterial || materialValue === CREATE)
          ? costPriceFromFields(materialCostTyped, linkedMaterial?.costPrice)
          : (linkedMaterial?.costPrice ?? null);
      const costDraft: StockDraft | null =
        realMaterial && materialCostPrice !== (linkedMaterial!.costPrice ?? null)
          ? {
              ...(stockDraft ?? {
                id: linkedMaterial!.id,
                name: linkedMaterial!.name,
                unit: linkedMaterial!.measurementUnit,
                minimum: String(linkedMaterial!.minimumStock ?? 0),
                requireSize: linkedMaterial!.requireSize,
                mode: 'none' as const,
                quantity: '',
                reason: '',
              }),
              costPrice: materialCostPrice,
            }
          : materialValue === CREATE && stockDraft && materialCostPrice !== null
            ? { ...stockDraft, costPrice: materialCostPrice }
            : stockDraft;
      const values = {
        id,
        baseVersion: editing?.version,
        description: String(data.get('description')).trim(),
        materialId: materialValue === CHOICE || materialValue === CREATE ? null : materialValue || null,
        materialOptions: materialValue === CHOICE ? choiceIds : [],
        ...(materialValue === CHOICE ? { confirmStage } : {}),
        price,
        shelfItem:
          !privateItem && materialValue !== CHOICE && pricing !== 'custom' && data.get('shelfItem') === 'on',
        private: privateItem,
        costing,
        packPrices: !privateItem && pricing === 'packs' ? packPricesFrom(packs) : [],
        priceTiers: !privateItem && pricing === 'ranges' ? tiersFrom(tiers) : [],
        customPrice: !privateItem && pricing === 'custom',
        production: {
          ...(!privateItem && extraMaterials
            ? { extraMaterials: true, ...(costCovered ? { costCovered: true } : {}) }
            : {}),
          ...(materialValue && !privateItem && Number(perItemText) !== 1
            ? { perItem: Number(perItemText) }
            : {}),
          ...(!privateItem && steps ? { steps } : {}),
          ...(!privateItem && leaveAt ? { materialsAt: leaveAt } : {}),
          // A partner item stays one (Partners page).
          ...(editing?.production?.partnerOf ? { partnerOf: editing.production.partnerOf } : {}),
        },
      };
      const event: ServiceEvent = {
        id: crypto.randomUUID(),
        kind: editing ? 'service.updated' : 'service.created',
        data: {
          ...values,
          modifiedBy: actor.id,
          modifiedByLabel: actor.label,
          modifiedAt: new Date().toISOString(),
        },
      };
      if (materialValue === CREATE && !stockDraft) throw Error('Enter base material details.');
      await onSaveMany([...itemMaterialEvents(ledgerFor(), event, costDraft), ...lookEvents(id)]);
      setError('');
      setEditor(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Enter a valid price.');
    }
  }
  const filterCount = [filter !== 'active', itemFilters.value.category, itemFilters.value.type].filter(
    Boolean,
  ).length;
  return (
    <>
      <section className="stats catalogue-stats">
        <article>
          <span>{w('Active services')}</span>
          <strong>{services.filter((item) => !item.archived).length}</strong>
          <small>{w('Services in your catalogue')}</small>
        </article>
        <article>
          <span>{w('Base materials')}</span>
          <strong>
            {
              new Set(
                services.filter((item) => !item.archived && item.materialId).map((item) => item.materialId),
              ).size
            }
          </strong>
          <small>{w('One material can support several services')}</small>
        </article>
        <article>
          <span>{w('Archived services')}</span>
          <strong>{services.filter((item) => item.archived).length}</strong>
          <small>Records retained</small>
        </article>
      </section>
      {error && !editor && !confirmation && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}
      {ready && !activeMaterials.length && (
        <div className="notice">
          {w(
            'You can create services without a material. Add a material when a service should deduct stock.',
          )}
        </div>
      )}
      <section className="panel">
        <div className="toolbar service-toolbar">
          <input
            aria-label={w('Search services')}
            placeholder={w('Search description, ID, material or price')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            className="secondary filter-icon-button"
            aria-label={filterCount ? `Filters, ${filterCount} active` : 'Filters'}
            title="Filters"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <Icon name="filter" />
            {filterCount > 0 && <span className="filter-count">{filterCount}</span>}
          </button>
          <ItemTagButtons filters={itemFilters} />
          <ToolbarActions
            more={
              <>
                <MenuToggle pinned pressed={audit} icon="audit" onClick={() => setAudit(!audit)}>
                  Audit view
                </MenuToggle>
                {onEditProduct && (
                  <button
                    className="secondary compact-action"
                    disabled={!ready || busy || !rights.editPrices}
                    aria-label={w('Edit product')}
                    title={w('Edit product')}
                    onClick={() => onEditProduct('')}
                  >
                    <Icon name="edit" />
                  </button>
                )}
              </>
            }
          >
            <button
              className="secondary"
              disabled={!ready || busy || !rights.editPrices}
              title="Creates the stock item and its shelf item together"
              onClick={() => {
                setProduct(true);
                setEditor(null);
                setConfirmation(null);
                setError('');
              }}
            >
              <Icon name="add" /> Add product
            </button>
            <button
              disabled={!ready || busy || !rights.editPrices}
              title={rights.editPrices ? undefined : seeOnly.prices}
              onClick={() => {
                openEditor('new');
                setConfirmation(null);
                setError('');
              }}
            >
              <Icon name="add" /> {w('Add service')}
            </button>
          </ToolbarActions>
        </div>
        {filtersOpen && (
          <div className="item-filter-fields" role="group" aria-label="Item filters">
            <select
              aria-label={w('Service status')}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="active">Active</option>
              <option value="archived">Archived</option>
              <option value="all">{w('All services')}</option>
            </select>
            <ItemFilterFields filters={itemFilters} />
          </div>
        )}
        <ItemTagRow filters={itemFilters} />
        {!ready ? (
          <div className="empty">{w('Loading services.')}</div>
        ) : !visible.length ? (
          <div className="empty">
            <h2>
              {w(
                query
                  ? 'No matching services'
                  : filter === 'archived'
                    ? 'No archived services'
                    : 'No services yet',
              )}
            </h2>
            <p>
              {w(
                query
                  ? 'Search by service description, ID, base material or price.'
                  : 'Create printing, pressing, binding and other services, with or without a stock material.',
              )}
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <ResponsiveTable
              columns={[
                { index: 0, label: w('Service'), details: [1, 3] },
                { index: 2, label: 'Price' },
                { index: -1, label: 'Actions', actions: true },
              ]}
              labels={{ 1: w('Material') }}
              extraSortOptions={[{ key: 'id', label: w('Service ID') }]}
            >
              <table>
                <thead>
                  <tr>
                    <SortHeader label={w('Service')} column="description" sort={sorting} />
                    <SortHeader label={w('Base material')} column="material" sort={sorting} />
                    <SortHeader label="Price" column="price" sort={sorting} />
                    <SortHeader label="Status" column="status" sort={sorting} />
                    {audit && auditHeaders(sorting)}
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((service) => {
                    const material = materials.find((item) => item.id === service.materialId);
                    return (
                      <tr key={service.id}>
                        <td>
                          <strong>{service.description}</strong>
                          <small className="record-id">{serviceCode(service.id, services)}</small>
                          {service.shelfItem && (
                            <small>
                              <span className="badge paid">Shelf</span> Collected when sold
                            </small>
                          )}
                          {service.private && (
                            <small>
                              <span className="badge partial">Private</span> Used in templates only
                            </small>
                          )}
                          {service.packPrices?.length ? (
                            <small>Packs: {maskAmounts(packList(service.packPrices))}</small>
                          ) : null}
                          {service.priceTiers?.length ? (
                            <small>Ranges: {maskAmounts(tierList(service.price, service.priceTiers))}</small>
                          ) : null}
                          {service.customPrice && <small>Price entered at each sale</small>}
                          {soldAt && soldAt.branches.length > 0 && !service.private && (
                            <small>
                              {chosenHere && !service.soldAt?.includes(soldAt.current) && (
                                <span className="badge unpaid">Not sold here</span>
                              )}{' '}
                              Sold at: {soldAt.locationsFor(service).join(', ') || 'No open sales branch'}
                            </small>
                          )}
                          {service.costing && (
                            <small>
                              {service.costing.key ? (
                                <>
                                  In templates as <code>{service.costing.key}</code>
                                </>
                              ) : null}
                              {canSeeCosts && hasCost(service.costing) ? (
                                <>
                                  {service.costing.key ? ': ' : ''}
                                  {ownBasis(service.costing) ? 'additional cost' : 'cost'}{' '}
                                  {currency(service.costing.amount!)} for {service.costing.per}{' '}
                                  {consumptionUnit(service, materials)}{' '}
                                  {maskAmounts(`(₦${canonical(costRate(service.costing))} each)`)}
                                </>
                              ) : null}
                              {!service.private && service.costing.key && (
                                <>
                                  {' '}
                                  · selling price as <code>{service.costing.key}_price</code>
                                </>
                              )}
                            </small>
                          )}
                        </td>
                        <td>
                          {service.materialOptions?.length
                            ? `${w('Choice')}: ${service.materialOptions
                                .map((id) => shortLabel(materials.find((m) => m.id === id)?.name ?? '?'))
                                .join(', ')}`
                            : service.materialId === null
                              ? w('No material')
                              : (material?.name ?? w('Material unavailable'))}
                          <small>
                            {material ? materialCode(material.id, materials) : ''}
                            {material?.archived ? w(' · Archived material') : ''}
                          </small>
                        </td>
                        <td className="cell-fit">
                          {currency(service.price)}
                          {service.base && (
                            <small>
                              {branchPrice?.branchName ?? 'Branch'} price · business{' '}
                              {currency(service.base.price)}
                            </small>
                          )}
                        </td>
                        <td className="cell-fit">
                          <span className={`badge ${service.archived ? 'unpaid' : 'paid'}`}>
                            {service.archived ? 'Archived' : 'Active'}
                          </span>
                          {owners && service.ownerBranch && <small>{owners.ownerName(service)}</small>}
                        </td>
                        {audit && auditCells(service, timestamp)}
                        <td>
                          <div className="material-actions">
                            {!service.archived && (
                              <button
                                className="text-button"
                                disabled={busy || !!owners?.block(service)}
                                title={owners?.block(service) || undefined}
                                onClick={() => {
                                  openEditor(service);
                                  setConfirmation(null);
                                  setError('');
                                }}
                              >
                                <Icon name="edit" /> Edit
                              </button>
                            )}
                            {!service.archived && rights.editPrices && (
                              <button
                                className="text-button"
                                disabled={busy}
                                data-opens-dialog
                                title={w('A new item filled in from this one')}
                                onClick={() => {
                                  duplicate(service);
                                  setConfirmation(null);
                                  setError('');
                                }}
                              >
                                <Icon name="add" /> Duplicate
                              </button>
                            )}
                            {!service.archived &&
                              !service.private &&
                              !service.customPrice &&
                              rights.editPrices &&
                              activeLists().length > 0 && (
                                <button
                                  className="text-button"
                                  disabled={busy}
                                  data-opens-dialog
                                  title={
                                    Object.keys(service.listPrices ?? {})
                                      .map(listName)
                                      .join(', ') || 'Retail only'
                                  }
                                  onClick={() => setListsFor(service)}
                                >
                                  <Icon name="payments" /> Price lists
                                </button>
                              )}
                            {!service.archived &&
                              branchPrice &&
                              rights.editPrices &&
                              !service.private &&
                              !service.customPrice && (
                                <button
                                  className="text-button"
                                  disabled={busy}
                                  onClick={() => {
                                    setPriceHere(service);
                                    setBranchPriceText((service.price / 100).toFixed(2));
                                    setError('');
                                  }}
                                >
                                  <Icon name="payments" /> Price here
                                </button>
                              )}
                            {!service.archived &&
                              soldAt &&
                              soldAt.branches.length > 0 &&
                              !service.private && (
                                <button
                                  className="text-button"
                                  disabled={busy}
                                  onClick={() => {
                                    setWhereSold(service);
                                    setSoldPicks(
                                      soldAt.branches
                                        .filter((b) => service.soldAt?.includes(b.id))
                                        .map((b) => b.id),
                                    );
                                    setError('');
                                  }}
                                >
                                  <Icon name="sales" /> Sold at
                                </button>
                              )}
                            {!service.archived && owners?.give && (
                              <button
                                className="text-button"
                                disabled={busy}
                                data-opens-dialog
                                title="Shared by the business, or one branch's own item"
                                onClick={() => {
                                  setOwnerOf(service);
                                  setOwnerPick(service.ownerBranch ?? '');
                                  setOwnerReason('');
                                  setError('');
                                }}
                              >
                                <Icon name="account" /> Owner
                              </button>
                            )}
                            {!service.archived && service.materialId && onEditProduct && (
                              <button
                                className="text-button"
                                disabled={busy || !!owners?.block(service)}
                                title={owners?.block(service) || 'Name, price and stock together'}
                                onClick={() => onEditProduct(service.id)}
                              >
                                <Icon name="edit" /> Price & name
                              </button>
                            )}
                            <button
                              className={`text-button ${service.archived ? '' : 'danger-text'}`}
                              disabled={busy || !!owners?.block(service)}
                              title={owners?.block(service) || undefined}
                              onClick={() => {
                                setConfirmation(service);
                                setEditor(null);
                                setError('');
                              }}
                            >
                              <Icon name={service.archived ? 'restore' : 'archive'} />{' '}
                              {service.archived ? 'Restore' : 'Archive'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ResponsiveTable>
          </div>
        )}
      </section>
      {confirmation && (
        <Modal
          title={`${confirmation.archived ? 'Restore' : 'Archive'} ${confirmation.description}?`}
          busy={busy}
          onClose={() => setConfirmation(null)}
        >
          {error && (
            <div className="notice" role="alert">
              {error}
            </div>
          )}
          <p>
            {w(
              confirmation.archived
                ? 'This service will be active again.'
                : 'Its price, base material link and audit details will be retained. You can restore it later.',
            )}
          </p>
          <div className="material-actions">
            <button
              className={confirmation.archived ? '' : 'danger-button'}
              disabled={busy}
              onClick={() =>
                void commit(confirmation.archived ? 'service.restored' : 'service.archived', {
                  id: confirmation.id,
                  baseVersion: confirmation.version,
                })
              }
            >
              <Icon name="archive" />{' '}
              {busy ? 'Saving...' : w(confirmation.archived ? 'Restore service' : 'Archive service')}
            </button>
            <button className="secondary" disabled={busy} onClick={() => setConfirmation(null)}>
              <Icon name="close" /> Cancel
            </button>
          </div>
        </Modal>
      )}
      {whereSold && soldAt && (
        <Modal
          title={`Where ${whereSold.description} is sold`}
          busy={busy}
          onClose={() => setWhereSold(null)}
        >
          <p>
            Branches that sell every item always sell it. Tick the branches that sell only chosen items and
            should sell this one. Linked catalogues follow their source.
          </p>
          {error && (
            <p role="alert" className="notice">
              {error}
            </p>
          )}
          {soldAt.branches.map((b) => (
            <label key={b.id} className="check-label">
              <input
                type="checkbox"
                checked={soldPicks.includes(b.id)}
                onChange={(e) =>
                  setSoldPicks(
                    e.target.checked ? [...soldPicks, b.id] : soldPicks.filter((id) => id !== b.id),
                  )
                }
              />
              {b.name}
            </label>
          ))}
          <div className="material-actions">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                try {
                  await soldAt.set(whereSold.id, soldPicks);
                  setWhereSold(null);
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : String(cause));
                }
              }}
            >
              <Icon name="save" /> Save
            </button>
          </div>
        </Modal>
      )}
      {ownerOf && owners?.give && (
        <Modal
          title={`Who owns ${ownerOf.description}?`}
          busy={busy}
          onClose={() => setOwnerOf(null)}
          footer={
            <DialogActions
              form="item-owner"
              busy={busy}
              disabled={ownerPick === (ownerOf.ownerBranch ?? '') || ownerReason.trim().length < 3}
              onCancel={() => setOwnerOf(null)}
            >
              <Icon name="save" /> Save
            </DialogActions>
          }
        >
          <form
            id="item-owner"
            onSubmit={async (e) => {
              e.preventDefault();
              const give = owners.give;
              if (!give) return;
              try {
                await give.set(ownerOf.id, ownerPick || null, ownerReason.trim());
                setOwnerOf(null);
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : String(cause));
              }
            }}
          >
            <p>{ownerHelp}</p>
            {error && (
              <p role="alert" className="notice">
                {error}
              </p>
            )}
            <label className="check-label">
              <input type="radio" name="owner" checked={ownerPick === ''} onChange={() => setOwnerPick('')} />
              Shared by the business
            </label>
            {owners.give.branches.map((b) => (
              <label key={b.id} className="check-label">
                <input
                  type="radio"
                  name="owner"
                  checked={ownerPick === b.id}
                  onChange={() => setOwnerPick(b.id)}
                />
                {b.name}'s own item
              </label>
            ))}
            <label>
              Reason
              <input
                value={ownerReason}
                maxLength={300}
                required
                onChange={(e) => setOwnerReason(e.target.value)}
                placeholder="e.g. only Zoo Road makes these"
              />
            </label>
          </form>
        </Modal>
      )}
      {listsFor && (
        <ListPricesDialog
          key={listsFor.id}
          service={services.find((x) => x.id === listsFor.id) ?? listsFor}
          actor={actor}
          busy={busy}
          onSave={async (events) => {
            await onSaveMany(events);
          }}
          branch={
            branchPrice?.setLists ? { name: branchPrice.branchName, save: branchPrice.setLists } : undefined
          }
          onClose={() => setListsFor(null)}
        />
      )}
      {priceHere && branchPrice && (
        <Modal title={`Price at ${branchPrice.branchName}`} busy={busy} onClose={() => setPriceHere(null)}>
          <p>
            {priceHere.description}: business price {currency(priceHere.base?.price ?? priceHere.price)}. A
            price here is used only in {branchPrice.branchName}
            {priceHere.base?.packPrices?.length ||
            priceHere.base?.priceTiers?.length ||
            priceHere.packPrices?.length ||
            priceHere.priceTiers?.length
              ? '; there the item is sold singly at this price (no packs or quantity ranges)'
              : ''}
            .
          </p>
          {error && (
            <p role="alert" className="notice">
              {error}
            </p>
          )}
          <label>
            Price at {branchPrice.branchName} (₦)
            <CurrencyInput
              aria-label="Branch price"
              value={branchPriceText}
              onValueChange={setBranchPriceText}
            />
          </label>
          <div className="material-actions">
            {priceHere.base && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={async () => {
                  try {
                    await branchPrice.set(priceHere.id, null);
                    setPriceHere(null);
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : String(cause));
                  }
                }}
              >
                Use business price
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                try {
                  await branchPrice.set(priceHere.id, money(branchPriceText || '0'));
                  setPriceHere(null);
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : String(cause));
                }
              }}
            >
              <Icon name="save" /> Save price
            </button>
          </div>
        </Modal>
      )}
      {editor && (
        <Modal
          title={w(editing ? 'Edit service' : copyOf ? 'Duplicate service' : 'Add service')}
          busy={busy}
          footer={
            <DialogActions form={formId} busy={busy} onCancel={() => setEditor(null)}>
              {w('Save service')}
            </DialogActions>
          }
          onClose={() => setEditor(null)}
        >
          {error && (
            <div className="notice" role="alert">
              {error}
            </div>
          )}
          {editing ? (
            <p className="material-id">
              {w('Service ID')}: {serviceCode(editing.id, services)}
            </p>
          ) : (
            <p className="muted">{w('A permanent service ID is generated when you save.')}</p>
          )}
          <form
            id={formId}
            key={editing ? editing.id + ':' + editing.version : copyOf ? `copy:${copyOf.id}` : 'new'}
            onSubmit={submit}
            onInvalidCapture={(e) => (e.target as HTMLElement).closest('details')?.setAttribute('open', '')}
          >
            <fieldset disabled={busy}>
              <div className="form-grid">
                <label>
                  {w('Service description')}
                  <input
                    name="description"
                    maxLength={500}
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    placeholder="e.g. A4 colour printing"
                    required
                  />
                </label>
                <label>
                  {w('Base material')}
                  <SearchSelect
                    label={w('Base material')}
                    name="material"
                    value={materialValue}
                    onChange={chooseMaterial}
                    pinned={[
                      { value: '', label: w('No material — service only') },
                      ...(!privateItem ? [{ value: CHOICE, label: w('A choice of materials…') }] : []),
                      { value: CREATE, label: 'Create base material' },
                    ]}
                    options={options.map((item) => ({
                      value: item.id,
                      label: `${shortLabel(item.name)} (${materialCode(item.id, materials)})${item.archived ? ' · Archived' : ''}`,
                      keywords: item.name,
                    }))}
                  />
                </label>
                {!privateItem && (
                  <label>
                    {pricing === 'custom'
                      ? 'Suggested price (₦)'
                      : pricing === 'ranges'
                        ? 'Price each for small orders (₦)'
                        : 'Price (₦)'}
                    <CurrencyInput
                      name="price"
                      readOnly={!rights.editPrices}
                      defaultValue={source ? (baseService(source).price / 100).toFixed(2) : ''}
                      onValueChange={setPriceText}
                      required
                    />
                  </label>
                )}
              </div>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={privateItem}
                  disabled={!rights.editPrices}
                  onChange={(e) => setPrivateItem(e.target.checked)}
                />
                Private: used in pricing templates only, never sold
              </label>
              {!rights.editPrices && <p className="muted">{seeOnly.prices}</p>}
              {!privateItem && (
                <label>
                  How it is priced
                  <select
                    aria-label="How it is priced"
                    disabled={!rights.editPrices}
                    value={pricing}
                    onChange={(e) => setPricing(e.target.value as typeof pricing)}
                  >
                    <option value="single">One price per item</option>
                    <option value="packs">Pack prices (e.g. 25 for ₦1,500)</option>
                    <option value="ranges">Price by quantity range (e.g. 1–25, 26–100, 101+)</option>
                    {materialValue !== CHOICE && (
                      <option value="custom">Price entered at each sale (e.g. consultation)</option>
                    )}
                  </select>
                  {pricing === 'custom' && (
                    <small>
                      Staff type the price for each sale. The suggested price fills in first and can be
                      changed.
                    </small>
                  )}
                </label>
              )}
              {!privateItem && materialValue !== CHOICE && pricing !== 'custom' && (
                <label className="checkbox">
                  <input type="checkbox" name="shelfItem" defaultChecked={source?.shelfItem ?? false} />
                  Sold off the shelf
                </label>
              )}
              <fieldset className="money-fields" disabled={!rights.editPrices}>
                {!privateItem && pricing === 'packs' && (
                  <PackPricesField value={packs} onChange={setPacks} unitPrice={kobo(priceText)} />
                )}
                {!privateItem && pricing === 'ranges' && (
                  <PriceTiersField value={tiers} onChange={setTiers} basePrice={kobo(priceText)} />
                )}
              </fieldset>
              <p className="muted">
                {w(
                  'Shelf items skip the job stages: they are marked Collected as soon as they are sold, with no deadline.',
                )}
              </p>
              <p className="muted">
                {w(
                  'Choose No material for services such as cap pressing, shirt pressing or binding with customer-supplied materials. These use quantity × price and do not deduct stock. Linked materials retain their Require Size setting.',
                )}
              </p>
              <details
                className="item-section"
                open={stockOpen}
                onToggle={(e) => setStockOpen(e.currentTarget.open)}
              >
                <summary>
                  <strong>{w('Stock & materials')}</strong>
                  <small>{stockSummary}</small>
                </summary>
                {linkedMaterial && !stockDraft && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={linkedMaterial.archived}
                    onClick={() =>
                      setStockDraft({
                        id: linkedMaterial.id,
                        name: linkedMaterial.name,
                        unit: linkedMaterial.measurementUnit,
                        minimum: String(linkedMaterial.minimumStock ?? 0),
                        requireSize: linkedMaterial.requireSize,
                        mode: 'none',
                        quantity: '',
                        reason: '',
                      })
                    }
                  >
                    <Icon name="edit" /> Edit base material
                  </button>
                )}
                {stockDraft && (
                  <fieldset className="material-choice">
                    <legend>{stockDraft.id ? 'Edit base material' : 'Create base material'}</legend>
                    {!!sharedMaterialUsers.length && (
                      <p className="notice" role="note">
                        This stock item is also used by{' '}
                        {sharedMaterialUsers.map((s) => s.description).join(', ')}. Changes apply to all of
                        them.
                      </p>
                    )}
                    {linkedMaterial && (
                      <p>
                        Current stock: {linkedMaterial.available} {linkedMaterial.measurementUnit}
                      </p>
                    )}
                    <div className="form-grid">
                      <label>
                        Material name
                        <input
                          aria-label="Material name"
                          maxLength={160}
                          value={stockDraft.name}
                          placeholder="Uses the item name if left empty"
                          onChange={(e) => setStockDraft({ ...stockDraft, name: e.target.value })}
                        />
                      </label>
                      <label>
                        Material unit
                        <select
                          aria-label="Material unit"
                          required
                          value={stockDraft.unit}
                          onChange={(e) => setStockDraft({ ...stockDraft, unit: e.target.value })}
                        >
                          {[...new Set([stockDraft.unit, ...units])].filter(Boolean).map((unit) => (
                            <option key={unit}>{unit}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Minimum stock
                        <input
                          aria-label="Material minimum stock"
                          type="number"
                          min="0"
                          step="0.001"
                          required
                          value={stockDraft.minimum}
                          onChange={(e) => setStockDraft({ ...stockDraft, minimum: e.target.value })}
                        />
                      </label>
                    </div>
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={stockDraft.requireSize}
                        onChange={(e) => setStockDraft({ ...stockDraft, requireSize: e.target.checked })}
                      />
                      Require size
                    </label>
                    {stockDraft.id && (
                      <label>
                        Stock change
                        <select
                          aria-label="Material stock change"
                          value={stockDraft.mode}
                          onChange={(e) =>
                            setStockDraft({
                              ...stockDraft,
                              mode: e.target.value as StockDraft['mode'],
                              quantity: '',
                              reason: '',
                            })
                          }
                        >
                          <option value="none">Leave stock unchanged</option>
                          <option value="add">Add to stock</option>
                          <option value="set">Set counted stock</option>
                        </select>
                      </label>
                    )}
                    {(!stockDraft.id || stockDraft.mode !== 'none') && (
                      <label>
                        {stockDraft.id ? 'Stock quantity' : 'Opening stock'}
                        <input
                          aria-label={stockDraft.id ? 'Material stock quantity' : 'Material opening stock'}
                          type="number"
                          min={stockDraft.mode === 'add' ? '0.001' : '0'}
                          step="0.001"
                          required
                          value={stockDraft.quantity}
                          onChange={(e) => setStockDraft({ ...stockDraft, quantity: e.target.value })}
                        />
                      </label>
                    )}
                    {stockDraft.id && stockDraft.mode !== 'none' && (
                      <label>
                        Reason
                        <input
                          aria-label="Material stock reason"
                          required
                          maxLength={500}
                          value={stockDraft.reason}
                          onChange={(e) => setStockDraft({ ...stockDraft, reason: e.target.value })}
                        />
                      </label>
                    )}
                    <small>The material and item changes are saved together when you save this item.</small>
                  </fieldset>
                )}
                {materialValue === CHOICE && !privateItem && (
                  <fieldset className="material-choice">
                    <legend>{w('Materials that can do this job')}</legend>
                    <p className="muted">
                      {w(
                        'Tick 2 to 10 materials with the same unit, for example 2 ft, 5 ft and 10 ft rolls. The price stays the same whichever is used. No stock is taken at the sale; staff confirm what was really used, and how much, when the job leaves the stage below.',
                      )}
                    </p>
                    <details
                      className="collapsible-list"
                      open={choicesOpen}
                      onToggle={(e) => setChoicesOpen(e.currentTarget.open)}
                    >
                      <summary>
                        {choiceIds.length
                          ? `${choiceIds.length} chosen: ${choiceIds
                              .map((id) => shortLabel(materials.find((m) => m.id === id)?.name ?? ''))
                              .join(', ')}`
                          : w('Choose the materials')}
                      </summary>
                      <div className="material-choice-list">
                        {materials
                          .filter((m) => !m.archived || choiceIds.includes(m.id))
                          .map((m) => (
                            <label className="checkbox" key={m.id}>
                              <input
                                type="checkbox"
                                checked={choiceIds.includes(m.id)}
                                onChange={(e) =>
                                  setChoiceIds((ids) =>
                                    e.target.checked ? [...ids, m.id] : ids.filter((x) => x !== m.id),
                                  )
                                }
                              />
                              {shortLabel(m.name)}
                              <small>
                                {m.measurementUnit}
                                {m.requireSize ? ' · by size' : ''}
                                {m.archived ? ' · Archived' : ''}
                              </small>
                            </label>
                          ))}
                      </div>
                    </details>
                    <label>
                      {w('Confirm material used when the job leaves')}
                      <select value={confirmStage} onChange={(e) => setConfirmStage(e.target.value)}>
                        {[...new Set([...confirmStages, confirmStage])].map((s) => (
                          <option key={s} value={s}>
                            {stage(s)}
                          </option>
                        ))}
                      </select>
                      <small>
                        {w(
                          'Moving a job past this stage, or straight to Completed, asks which material was used and how much.',
                        )}
                      </small>
                    </label>
                  </fieldset>
                )}
                {materialValue && !privateItem && (
                  <label>
                    {w('Material used per item')}
                    <input
                      aria-label="Material used per item"
                      type="number"
                      min="0.001"
                      max="10000"
                      step="0.001"
                      value={perItemText}
                      onChange={(e) => setPerItemText(e.target.value)}
                    />
                    <small>
                      {w(
                        'How many units of the material one item takes. Example: A2 lamination from film counted in A4 units uses 4 (A4 = 1, A3 = 2).',
                      )}
                    </small>
                  </label>
                )}
                {!privateItem && (
                  <fieldset className="choice-materials">
                    <legend>{w('Materials added in production')}</legend>
                    <label className="check-label">
                      <input
                        type="checkbox"
                        checked={extraMaterials}
                        onChange={(e) => setExtraMaterials(e.target.checked)}
                      />
                      {w('Accepts additional materials')}
                    </label>
                    {extraMaterials && (
                      <label className="check-label">
                        <input
                          type="checkbox"
                          checked={costCovered}
                          onChange={(e) => setCostCovered(e.target.checked)}
                        />
                        {w("Their cost is already in this item's price")}
                      </label>
                    )}
                    <small>
                      {w(
                        'In production, staff can add any material from stock with the amount used (for example board, lamination and glue for a paper bag). Stock is taken when added; the price does not change.',
                      )}
                    </small>
                    {!source?.shelfItem && (
                      <label>
                        {w('Materials leave stock')}
                        <select
                          aria-label="Materials leave stock"
                          value={leaveAt}
                          onChange={(e) => setLeaveAt(e.target.value as typeof leaveAt)}
                        >
                          <option value="">As the business does (Business Settings)</option>
                          <option value="checkout">At checkout</option>
                          <option value="production">In production (at the materials check)</option>
                        </select>
                      </label>
                    )}
                  </fieldset>
                )}
              </details>
              {canSeeCosts && (
                <details className="item-section">
                  <summary>
                    <strong>Cost</strong>
                    <small>{costSummary}</small>
                  </summary>
                  {costLine && <p className="cost-line">{costLine}</p>}
                  {!canEditCosts && <p className="muted">{seeOnly.costs}</p>}
                  <fieldset className="money-fields" disabled={!canEditCosts}>
                    {(realMaterial || materialValue === CHOICE || materialValue === CREATE) && (
                      <fieldset className="cost-methods">
                        <legend>How this item is costed</legend>
                        {(['material', 'own', 'total'] as const).map((m) => (
                          <label className="check-label" key={m}>
                            <input
                              type="radio"
                              name="costMethod"
                              checked={method === m}
                              onChange={() => chooseMethod(m)}
                            />
                            <span>
                              {costMethodLabels[m]}
                              <small>{methodHelp[m]}</small>
                            </span>
                          </label>
                        ))}
                      </fieldset>
                    )}
                    {costChange && (
                      <label className="check-label notice">
                        <input
                          type="checkbox"
                          checked={costChangeOk}
                          onChange={(e) => setCostChangeOk(e.target.checked)}
                        />
                        {costChangeText}
                      </label>
                    )}
                    {formMaterial && (
                      <MaterialCostField
                        label={`${w('Material')} cost price`}
                        unit={materialUnit}
                        amount={materialCostTyped.amount}
                        per={materialCostTyped.per}
                        onChange={setMaterialCostTyped}
                        help={materialCostHelp(
                          typedMaterialCost.source === 'borrowed'
                            ? `It now borrows ${naira(typedMaterialCost.kobo ?? 0)} from ${typedMaterialCost.item}. `
                            : '',
                          sharedMaterialUsers.length,
                        )}
                      />
                    )}
                    {method !== 'material' && (
                      <div className="form-grid hint-grid">
                        <label>
                          {privateItem
                            ? 'Cost (₦)'
                            : method === 'own'
                              ? 'Additional cost (₦, optional)'
                              : 'Fixed total cost (₦, optional)'}
                          <CurrencyInput
                            name="costAmount"
                            aria-label="Cost amount"
                            value={costText}
                            onValueChange={(v) => {
                              typeCost(v, costPerText);
                            }}
                            required={privateItem && !formMaterial}
                          />
                          <small>
                            {method === 'own'
                              ? `What this item adds on top of the ${w('material')}: printing, labour, ink…`
                              : 'What it costs you in all. It does not follow any price.'}
                          </small>
                        </label>
                        <label>
                          For how many units
                          <input
                            name="costPer"
                            type="number"
                            min="0.001"
                            step="0.001"
                            value={costPerText}
                            onChange={(e) => typeCost(costText, e.target.value)}
                          />
                          <small>
                            Units are the {w('material')}'s unit, or items. e.g. ₦5,000 for 500 sheets: enter
                            500. Kept exactly as typed.
                          </small>
                        </label>
                        <label>
                          Bought as (optional)
                          <input
                            name="costUnit"
                            maxLength={40}
                            defaultValue={source?.costing?.unit ?? ''}
                            placeholder="e.g. ream"
                          />
                        </label>
                      </div>
                    )}
                  </fieldset>
                </details>
              )}
              <FormulaNameSection
                itemName={itemName}
                value={costKey}
                onChange={setCostKey}
                services={services}
                templates={templates}
                ownId={editing?.id}
                was={editing?.costing?.key}
                privateItem={privateItem}
              />
              {!privateItem && (
                <details className="item-section">
                  <summary>
                    <strong>Production steps</strong>
                    <small>{stepsSummary}</small>
                  </summary>
                  <ItemSteps
                    value={steps}
                    onChange={setSteps}
                    kind={source?.shelfItem ? 'shelf' : 'service'}
                  />
                </details>
              )}
              {!privateItem && (
                <details className="item-section">
                  <summary>
                    <strong>Look: icon, category, code & tags</strong>
                    <small>{lookSummary}</small>
                  </summary>
                  <ItemLookFields
                    look={look}
                    onChange={setLook}
                    services={services}
                    serviceId={editing?.id ?? ''}
                    name={itemName}
                    onError={setError}
                    tagText={tagText}
                    setTagText={setTagText}
                  />
                </details>
              )}
            </fieldset>
          </form>
        </Modal>
      )}
      {product && (
        <AddProduct
          services={services}
          materials={materials}
          busy={busy}
          actor={actor}
          onSaveMany={onSaveMany}
          onClose={() => setProduct(false)}
        />
      )}
    </>
  );
}
