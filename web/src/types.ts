export interface Customer {
  id: string;
  name: string;
  /** The name messages greet them by ({customer}); empty: their first name. */
  calledAs?: string;
  /** Price list they buy on (price-lists.mjs; '' or missing = retail). */
  priceList?: string;
  phone: string;
  address: string;
  creditLimit: number;
  /** Where they were added (left out = main branch). */
  branchId?: string | null;
  /** Each branch's own credit limit (left out = creditLimit). */
  creditLimits?: Record<string, number>;
  /** Branches this customer was added to from another branch (by phone number). */
  linkedBranches?: string[];
  /** On a branch device: the customer's own limit (creditLimit is then this branch's). */
  baseCreditLimit?: number;
  /** On a branch device: added here or has records here (the Customers page lists these). */
  workedHere?: boolean;
  archived: boolean;
  version: number;
  createdAt: string;
  createdBy: string | null;
  createdByLabel: string;
  modifiedBy: string | null;
  modifiedByLabel: string;
  modifiedAt: string;
  lastEventId: string | null;
}
export type FormulaTree = { op: string; args: (string | FormulaTree)[] };
export type TemplateVariable = {
  key: string;
  label: string;
  /** number, named options, a choice of costed items (material selection) or yes/no. */
  kind: 'number' | 'options' | 'material' | 'yesno';
  unit: string;
  default: number;
  min: number;
  max: number;
  integer: boolean;
  clientVisible: boolean;
  options?: { value: number; label: string; serviceId?: string }[];
};
export type TemplateComputed = {
  key: string;
  label: string;
  unit: string;
  formula: string;
  expression?: FormulaTree;
  /**
   * Take this quantity out of stock: from the selected item of a material variable, one item, or a
   * product with variants (the variant picked at checkout, or confirmed in production).
   */
  stock: { variable: string } | { serviceId: string } | { variantGroup: string } | null;
  /** Show this value on client quotes and documents (off unless chosen). */
  clientVisible?: boolean;
};
export type ExpenseCalculation = { method: string; rate: string; input: string; capacity: string };
export type TemplateExpense = {
  key: string;
  label: string;
  formula: string;
  expression?: FormulaTree;
  calculation?: ExpenseCalculation;
};
export type TemplatePricing = {
  method: 'markup' | 'margin';
  rate: number;
  floor: number;
  maxDiscount: number;
  rounding: number;
  /** A profit rate per price list (Wholesale…): { list: { rate, floor } }. */
  listRates?: Record<string, { rate: number; floor: number }>;
};
export type PricingTemplate = {
  id: string;
  name: string;
  /** A one-time template built for one job (Custom price): kept in the job, never saved. */
  custom?: boolean;
  category: string;
  /** Labels for finding templates; a template may have several (unlike its one category). */
  tags?: string[];
  description: string;
  version: number;
  archived: boolean;
  variables: TemplateVariable[];
  computed: TemplateComputed[];
  expenses: TemplateExpense[];
  pricing: TemplatePricing;
  /** Materials may be added in production; costCovered: the formula already prices them. */
  production?: { extraMaterials?: boolean; costCovered?: boolean; workflowId?: string; steps?: Step[] };
};
export type PricingSettings = {
  enabled: boolean;
  maxTemplates?: number;
  /** The money permissions, by rank (money-rights.mjs): see costs, change costs, change prices, see profit. */
  auditRanks?: number[];
  costEditRanks?: number[];
  priceEditRanks?: number[];
  profitRanks?: number[];
  /** Who may build a custom price (a one-time template for one job); Admins and above by default. */
  customRank?: number;
  templates: PricingTemplate[];
};
export type TemplateReference = {
  serviceId: string;
  key: string;
  name: string;
  version: number;
  /** Left out for an item costed by its material only. */
  amount?: number;
  per?: number;
  purchaseUnit?: string;
  unit: string;
  /** Naira per unit, exact decimal text. */
  rate: string;
  /** 'own': its material's rate is added; 'material': only its material's cost (item-cost.mjs). */
  basis?: 'own' | 'material';
  materialRate?: string;
  /** Part of this cost was not known when it was priced (snapshotUnknownCosts). */
  unknown?: true;
  /** 'price' when the formula used the selling price (name_price) rather than the cost. */
  kind?: 'price';
};
export type TemplateSnapshot = {
  template: PricingTemplate;
  /** The price list it was priced on (left out = retail). */
  priceList?: string;
  inputs: Record<string, number>;
  references: TemplateReference[];
  outputs: { key: string; label: string; unit: string; value: string }[];
  expenses: { key: string; label: string; amount: string }[];
  /** cost and raw are naira (exact text); amount and minimum are kobo. */
  price: { cost: string; raw: string; amount: number; minimum: number };
  stock: {
    materialId: string;
    serviceId: string;
    name: string;
    unit: string;
    quantity: number;
    stockEventId: string;
    stockCountEventId: string | null;
  }[];
  /** Items with a choice of materials: confirmed in production, not taken at the sale. */
  /** Variants picked at checkout, by computed key (the variant's item id). */
  variantPicks?: Record<string, string>;
  choices?: {
    serviceId: string;
    name: string;
    options: string[];
    confirmStage: string;
    unit: string;
    work: number;
  }[];
};
export interface CustomerCommand {
  id: string;
  name?: string;
  phone?: string;
  address?: string;
  creditLimit?: number;
  createdAt?: string;
  baseVersion?: number;
  modifiedBy?: string;
  modifiedByLabel?: string;
  modifiedAt?: string;
}
export type CustomerEvent = {
  id: string;
  kind: 'customer.created' | 'customer.updated' | 'customer.archived' | 'customer.restored';
  data: CustomerCommand;
};
export type MaterialChoice = {
  options: string[];
  confirmStage: string;
  work: number;
  plannedMaterialId?: string;
  /** A template job using several items with a choice of materials: each item is confirmed. */
  groups?: { name: string; options: string[]; unit: string; work: number }[];
};
export type JobMaterialEvent = {
  id: string;
  kind: 'job.material_used';
  data: {
    id: string;
    baseVersion: number;
    usages: { id: string; materialId: string; quantity: number; group?: number }[];
    modifiedBy: string;
    modifiedByLabel: string;
    modifiedAt: string;
  };
};
export interface Job {
  /** The price list it was sold on (left out = retail). */
  priceList?: string;
  /** Moved to its stage from a printed job list: that list's number. */
  lastSheet?: string;
  dueHistory?: {
    id: string;
    from: string;
    to: string;
    reason: string;
    changedBy: string;
    changedAt: string;
  }[];
  templateInputs?: Record<string, number | string>;
  /** Who owned its item when it was sold: a branch, or 'main' for the business (branches.mjs itemOwnerAtSale). */
  itemOwner?: string;
  /** Costs per unit when the job was sold (kobo), stamped by the business; see profit.mjs. */
  costRates?: { service: number | null; materials: Record<string, number | null>; at?: string };
  templateSnapshot?: TemplateSnapshot;
  workflow?: string[];
  /** Sold off the shelf (from the service at checkout). */
  shelfItem?: boolean;
  id: string;
  customerId: string;
  service: string;
  description: string;
  amount: number;
  createdAt: string;
  checkoutId?: string;
  checkoutPosition?: number;
  serviceId?: string;
  materialId?: string | null;
  quantity?: number;
  width?: number | null;
  height?: number | null;
  source?: string;
  sourceNote?: string;
  /** Deadline (ISO time); absent when the job has none. */
  dueAt?: string;
  /** Discounts: price before discount, the job's own discount, its share of an order discount. */
  discount?: { kind: 'percent' | 'amount'; value: number; reason?: string };
  grossAmount?: number;
  lineDiscount?: number;
  orderDiscountShare?: number;
  discountAmount?: number;
  createdBy?: string | null;
  createdByLabel?: string | null;
  unitPrice?: number;
  /** A choice-of-materials job: its linked materials, confirmation stage and size in material units. */
  materialChoice?: MaterialChoice;
  /** When the job entered its current stage, and time on hold at that stage (ms). */
  stageAt?: string;
  stageHeldMs?: number;
  /** The workflow it was sold with: its name and hours per stage. */
  workflowName?: string;
  stageHours?: Record<string, number>;
  /** 'production': the sale took nothing; its materials check takes them (stock-count.mjs reservedStock). */
  materialsAt?: 'production';
  /** A partner item's order (partners.mjs partnerSplit), and whether its stock moves were recorded. */
  partner?: { itemId: string; fromStock: number; toMake: number; made: number; design: number };
  partnerBuild?: { itemId: string; quantity: number; design: number };
  partnerTaken?: boolean;
  partnerCredited?: boolean;
  /** A partner's item sold to someone else by an Admin or higher: the reason given. */
  partnerOverride?: string;
  /** Timed by ratio: each stage's share (%) of the job's time (stage-time.mjs). */
  stageShares?: Record<string, number>;
  /** On hold: what it waits for, who held it and at which stage. */
  hold?: {
    reason: string;
    note: string;
    heldBy: string;
    heldByLabel: string;
    heldAt: string;
    stage: string;
    /** The deadline moves later by the time on hold when the job is resumed. */
    extendDeadline?: boolean;
  };
  holdHistory?: {
    reason: string;
    note: string;
    heldByLabel: string;
    heldAt: string;
    stage: string;
    resumedByLabel: string;
    resumedAt: string;
  }[];
  /** Part orders (job-handover.mjs): done so far, and each part handed to the customer. */
  progress?: {
    done: number;
    /** Items collected by handovers so far (the handover list keeps only the latest 200). */
    collected?: number;
    doneByLabel?: string;
    doneAt?: string;
    handovers: {
      id: string;
      quantity: number;
      collectedBy: string;
      note: string;
      at: string;
      byLabel: string;
    }[];
    /** Handovers taken back by an admin or manager, kept for the record. */
    removed?: {
      id: string;
      quantity: number;
      collectedBy: string;
      note: string;
      at: string;
      byLabel: string;
      removedAt: string;
      removedByLabel: string;
      reason: string;
    }[];
  };
  /** Materials added in production (services and templates that accept them): current totals. */
  extraMaterials?: {
    usages: { materialId: string; quantity: number }[];
    /** The template's or service's price already covers their cost. */
    costCovered?: boolean;
    updatedBy: string;
    updatedByLabel: string;
    updatedAt: string;
  };
  /** Takes stock: confirms its materials in production (material-check.mjs). */
  checkMaterials?: boolean;
  /** What production used: sent for approval (pending) or confirmed by an Admin or higher. */
  materialCheck?: {
    status: 'pending' | 'confirmed';
    usages: { id: string; line: string; materialId: string; quantity: number }[];
    requestedBy?: string;
    requestedByLabel?: string;
    requestedAt?: string;
    confirmedBy?: string;
    confirmedByLabel?: string;
    confirmedAt?: string;
    /** Who last recorded the usages (after a correction), and their rank. */
    recordedBy?: string;
    recordedByLabel?: string;
    recordedByRank?: number;
    correctedAt?: string;
    /** Every correction, applied or declined (material-corrections.mjs). */
    corrections?: MaterialCorrectionEntry[];
  };
  /** A correction of the confirmed materials waiting for approval. */
  materialCorrection?: {
    id: string;
    usages: MaterialCheckUsage[];
    before: MaterialCheckUsage[];
    reason: string;
    requestedBy: string;
    requestedByLabel: string;
    requestedByRank: number;
    requestedAt: string;
    approverRank: number;
    counted?: boolean;
  };
  /** The material(s) confirmed as used in production. */
  materialUsed?: {
    usages: { id?: string; materialId: string; quantity: number; group?: number }[];
    confirmedBy: string;
    confirmedByLabel: string;
    confirmedAt: string;
  };
  /** Packs this job was sold as (pack-priced products): [{ quantity, price, count }]. */
  packBreakdown?: { quantity: number; price: number; count: number }[];
  /** Charged by quantity range: the range the quantity fell in, e.g. "26–100". */
  priceRange?: string;
  materialNeeded?: number;
  measurementUnit?: string;
  requireSize?: boolean;
  serviceVersion?: number;
  productionStatus?: string;
  version?: number;
  modifiedBy?: string | null;
  modifiedByLabel?: string | null;
  modifiedAt?: string | null;
  lastEventId?: string | null;
}
export interface Allocation {
  jobId: string;
  amount: number;
}
export interface Payment {
  refundId?: string;
  /** A carried-forward wallet total on a device keeping recent history only (not a real payment). */
  carryForward?: boolean;
  methodLabel?: string;
  id: string;
  customerId: string;
  amount: number;
  method: 'Cash' | 'POS' | 'Transfer' | 'Other';
  paidOn: string;
  reference: string;
  allocations: Allocation[];
  createdAt: string;
  walletUsed?: number;
  walletAdded?: number;
  checkoutId?: string;
}
export interface Material {
  /** None of the items this device's branch sells use it, and the branch holds none. */
  hiddenHere?: boolean;
  /** The minimum set at this device's branch or store (branches.mjs withLocationMinimums). */
  minimumHere?: number;
  minimumStock?: number;
  /** Cost price per unit in kobo (Estimated cost method; plans/actual-cost-v2.md). */
  costPrice?: number;
  /** It never borrows its cost from an item: new materials, and any that has had its own cost price (item-cost.mjs). */
  ownCostOnly?: boolean;
  id: string;
  name: string;
  available: number;
  measurementUnit: string;
  requireSize: boolean;
  /** Its stock can be split into a smaller material (Materials → Split). */
  canSplit?: boolean;
  archived: boolean;
  version: number;
  createdBy: string;
  createdByLabel: string;
  createdAt: string;
  modifiedBy: string;
  modifiedByLabel: string;
  modifiedAt: string;
  lastEventId: string;
}
export interface MaterialCommand {
  minimumStock?: number;
  costPrice?: number | null;
  id: string;
  name?: string;
  available?: number;
  measurementUnit?: string;
  requireSize?: boolean;
  canSplit?: boolean;
  baseVersion?: number;
  quantity?: number;
  reason?: string;
  /** material.stock_added: what the supplier charged for this quantity (kobo), see actual-cost.mjs. */
  cost?: RestockCost;
  /** material.split: the smaller material, its version, how many one item of this makes, the
   * id of its history entry, and whether it is put back together (join) instead of split. */
  toId?: string;
  toBaseVersion?: number;
  yield?: number;
  toEventId?: string;
  /** material.split into several smaller materials (replaces toId/toBaseVersion/yield/toEventId). */
  pieces?: { toId: string; toBaseVersion: number; toEventId: string; yield: number }[];
  join?: boolean;
  /** Split: the share lost in cutting (Actual cost method), 0 to 100. */
  wastePercent?: number;
  modifiedBy: string;
  modifiedByLabel: string;
  modifiedAt: string;
}
export type MaterialEvent = {
  id: string;
  kind:
    | 'material.created'
    | 'material.updated'
    | 'material.archived'
    | 'material.restored'
    | 'material.stock_added'
    | 'material.stock_set'
    | 'material.split';
  data: MaterialCommand;
};
export interface RestockCost {
  supplierPrice: number;
  supplier?: string;
  included?: string;
}
export interface MaterialSnapshot {
  /** On a restock's history line: its supplier price. */
  cost?: RestockCost;
  /** On a split's line: the quantity lost in cutting (its Waste %). */
  wasteQuantity?: number;
  minimumStock?: number;
  name?: string;
  available?: number;
  measurementUnit?: string;
  requireSize?: boolean;
  archived?: boolean;
}
export interface MaterialHistoryEntry {
  id: string;
  materialId: string;
  materialName: string;
  measurementUnit: string;
  action:
    | MaterialEvent['kind']
    | 'material.job_used'
    | 'material.expense_stock_changed'
    | 'material.wasted'
    | 'material.sale_returned'
    | 'material.job_corrected'
    | 'material.transferred';
  expenseId?: string;
  jobId?: string;
  checkoutId?: string;
  beforeAvailable: number | null;
  afterAvailable: number;
  reason: string;
  changedBy: string;
  changedByLabel: string;
  changedAt: string;
  before: MaterialSnapshot | null;
  after: MaterialSnapshot;
  detailsComplete: boolean;
  /** The server's cost per unit this line moved at (kobo), and whether it was an actual cost. */
  unitCost?: number;
  costActual?: boolean;
}
export interface Service {
  /** Its icon on the Quick sale screen (ItemIcon names) and its category. */
  icon?: string;
  category?: string;
  /** Optional item code (unique in the business), e.g. STA-001. */
  code?: string;
  /** Up to 10 tags, for search and the Quick sale tiles. */
  tags?: string[];
  /** Least that may be sold in one sale, in pieces (0 or missing: no minimum). */
  minQuantity?: number;
  /** Prices on each price list (price-lists.mjs): none = sold at the retail price on that list. */
  listPrices?: Record<string, ListPrice>;
  /** Branches that sell only chosen items and sell this one (branches.mjs soldAt). */
  soldAt?: string[];
  /** The branch this item belongs to; none = shared by the business (plans/branch-services.md). */
  ownerBranch?: string | null;
  /** Put aside on this device: its branch does not sell it (branches.mjs chosenItemsLedger). */
  notSoldHere?: boolean;
  id: string;
  description: string;
  materialId: string | null;
  price: number;
  /** Sold off the shelf: no production stages, Collected as soon as it is sold. */
  shelfItem?: boolean;
  /** Used only inside pricing templates; never offered for sale. */
  private?: boolean;
  /** Template cost: amount (kobo) for `per` consumption units, bought as `unit`; `key` names it in formulas. */
  costing?: ServiceCosting | null;
  /** Prices for packs of this product (kobo for `quantity` pieces); sold as packs plus loose pieces. */
  packPrices?: PackPrice[];
  /** Price by quantity range: from this quantity up, `price` (kobo) per item; below the first, `price`. */
  priceTiers?: PriceTier[];
  /** The price is entered at each sale (e.g. consultation); `price` is only the suggested amount. */
  customPrice?: boolean;
  /** Variants of one product (colours, sizes…) share this id; each has its own stock item. */
  variantGroup?: string | null;
  /** This variant's name, e.g. "Blue". */
  variantName?: string | null;
  /** A choice of materials (2–10 linked); the material used is confirmed in production. */
  materialOptions?: string[];
  /** The stage after which the material used is confirmed (the business's stage name). */
  confirmStage?: string;
  /** Materials in production: added materials allowed, their cost covered, material per item. */
  production?: ServiceProduction;
  archived: boolean;
  version: number;
  createdBy: string;
  createdByLabel: string;
  createdAt: string;
  modifiedBy: string;
  modifiedByLabel: string;
  modifiedAt: string;
  lastEventId: string;
  /** Priced for this device's branch: the business's own prices (see branches.mjs baseService). */
  base?: { price: number; packPrices?: PackPrice[]; priceTiers?: PriceTier[] };
  branchPriced?: boolean;
}
/** Template use: a formula name, and optionally a cost (amount in kobo for `per` units). */
export type ServiceCosting = {
  /** Left out when the item has a cost but is not named in pricing templates. */
  key?: string;
  amount?: number;
  per?: number;
  unit?: string;
  /** 'own': the amount is the item's own part, on top of its material's cost (item-cost.mjs). */
  basis?: 'own';
};
export type ServiceProduction = {
  extraMaterials?: boolean;
  costCovered?: boolean;
  perItem?: number;
  /** Older: the saved workflow its jobs followed. */
  workflowId?: string;
  /** Its own steps between Added and Completed (none: the business's usual steps). */
  steps?: Step[];
  /** When its materials leave stock (none: the business's choice). */
  materialsAt?: 'checkout' | 'production';
  /** Made for one partner (the customer's id; partners.mjs). */
  partnerOf?: string;
};
/** A production step between Added and Completed, with an optional time (minutes, typed in unit). */
export type Step = { name: string; minutes?: number; unit?: 'm' | 'h' | 'd'; share?: number };
export type JobExtraMaterialsEvent = {
  id: string;
  kind: 'job.extra_materials_set';
  data: {
    id: string;
    baseVersion: number;
    usages: { id: string; materialId: string; quantity: number }[];
    modifiedBy: string;
    modifiedByLabel: string;
    modifiedAt: string;
  };
};
export type MaterialCheckUsage = { id: string; line: string; materialId: string; quantity: number };
export type MaterialCorrectionEntry = {
  id: string;
  status: 'applied' | 'declined';
  at: string;
  by: string;
  byLabel: string;
  byRank?: number;
  reason: string;
  before: MaterialCheckUsage[];
  after: MaterialCheckUsage[];
  counted?: boolean;
  alert?: boolean;
  alertFor?: string;
  approvedBy?: string;
  approvedByLabel?: string;
  approvedAt?: string;
  decidedBy?: string;
  decidedByLabel?: string;
  decidedAt?: string;
  note?: string;
};
export type JobMaterialCorrectionEvent =
  | {
      id: string;
      kind: 'job.materials_corrected';
      data: {
        id: string;
        baseVersion: number;
        requestId: string;
        route: 'direct' | 'request' | 'alert';
        reason: string;
        usages: MaterialCheckUsage[];
        stockIds?: Record<string, string>;
        counted?: boolean;
        modifiedBy: string;
        modifiedByLabel: string;
        modifiedByRank: number;
        modifiedAt: string;
      };
    }
  | {
      id: string;
      kind: 'job.material_correction_decided';
      data: {
        id: string;
        baseVersion: number;
        requestId: string;
        approve: boolean;
        note: string;
        stockIds?: Record<string, string>;
        modifiedBy: string;
        modifiedByLabel: string;
        modifiedByRank: number;
        modifiedAt: string;
      };
    };
export type JobMaterialsCheckEvent = {
  id: string;
  kind: 'job.materials_checked';
  data: {
    id: string;
    baseVersion: number;
    mode: 'confirm' | 'request';
    usages: { id: string; line: string; materialId: string; quantity: number }[];
    stockIds?: Record<string, string>;
    modifiedBy: string;
    modifiedByLabel: string;
    modifiedAt: string;
  };
};
export type FieldEvent = {
  id: string;
  kind: 'service.display_set' | 'customer.called_as_set';
  data: {
    id: string;
    baseVersion: number;
    icon?: string;
    category?: string;
    code?: string;
    tags?: string[];
    minQuantity?: number;
    listPrices?: Record<string, ListPrice>;
    calledAs?: string;
    priceList?: string;
    modifiedBy: string;
    modifiedByLabel: string;
    modifiedAt: string;
  };
};
export type JobHandoverEvent = {
  id: string;
  kind: 'job.done_recorded' | 'job.handed_over' | 'job.handover_removed';
  data: {
    id: string;
    baseVersion: number;
    done?: number;
    handoverId?: string;
    quantity?: number;
    collectedBy?: string;
    note?: string;
    reason?: string;
    modifiedBy: string;
    modifiedByLabel: string;
    modifiedAt: string;
  };
};
export type JobHoldEvent = {
  id: string;
  kind: 'job.held' | 'job.resumed';
  data: {
    id: string;
    baseVersion: number;
    reason?: string;
    note?: string;
    modifiedBy: string;
    modifiedByLabel: string;
    modifiedAt: string;
  };
};
export type ListPrice = { price: number; tiers?: PriceTier[]; packs?: PackPrice[]; min?: number };
export interface PriceTier {
  from: number;
  price: number;
}
export interface PackPrice {
  quantity: number;
  price: number;
}
export interface ServiceCommand {
  production?: ServiceProduction;
  materialOptions?: string[];
  confirmStage?: string;
  packPrices?: PackPrice[];
  priceTiers?: PriceTier[];
  customPrice?: boolean;
  variantGroup?: string | null;
  variantName?: string | null;
  shelfItem?: boolean;
  private?: boolean;
  costing?: ServiceCosting | null;
  id: string;
  description?: string;
  materialId?: string | null;
  price?: number;
  baseVersion?: number;
  modifiedBy: string;
  modifiedByLabel: string;
  modifiedAt: string;
}
export type ServiceEvent = {
  id: string;
  kind: 'service.created' | 'service.updated' | 'service.archived' | 'service.restored';
  data: ServiceCommand;
};
export interface CheckoutJob extends Job {
  stockCountEventId?: string | null;
  materialId: string | null;
  materialNeeded: number;
  serviceId: string;
  unitPrice: number;
  measurementUnit: string;
  requireSize: boolean;
  serviceVersion: number;
}
export interface CheckoutRecord {
  /** Split payment: each method's part (2–6), adding up to the money received. */
  splits?: { id?: string; method: string; methodLabel?: string; accountId?: string; amount: number }[];
  /** A refund slip shown like a receipt (receipts.mjs refundSlipRecord); left out on sales. */
  kind?: 'refund';
  refundAmount?: number;
  /** The quotation this sale was made from (marked converted with it). */
  quotationId?: string;
  accountId?: string;
  termsAndConditions?: string;
  /** Whole-order discount as entered, and all discounts on this checkout in kobo. */
  orderDiscount?: { kind: 'percent' | 'amount'; value: number; reason?: string } | null;
  discountTotal?: number;
  corrected?: boolean;
  countedMaterialJobs?: string[];
  methodLabel?: string;
  drawerClosingId?: string | null;
  id: string;
  customerId: string;
  newCustomer: CustomerEvent | null;
  customerSnapshot: { id: string; name: string; phone: string; address: string };
  jobBalances: {
    id: string;
    description: string;
    service: string;
    amount: number;
    paidBefore: number;
    paidThisCheckout: number;
    outstandingAfter: number;
  }[];
  jobs: CheckoutJob[];
  expectedAccount: string;
  cashReceived: number;
  useWallet: boolean;
  override: Allocation[] | null;
  method: string;
  paidOn: string;
  reference: string;
  createdBy: string;
  createdByLabel: string;
  createdAt: string;
  total: number;
  allocations: Allocation[];
  allocated: number;
  walletUsed: number;
  walletAdded: number;
  walletAfter: number;
  outstandingBefore: number;
  outstandingAfter: number;
}
export type CheckoutEvent = { id: string; kind: 'checkout.completed'; data: CheckoutRecord };
export type JobStatusEvent = {
  id: string;
  kind: 'job.status_changed';
  data: {
    id: string;
    baseVersion: number;
    status: string;
    modifiedBy: string;
    modifiedByLabel: string;
    modifiedAt: string;
  };
};
export interface DrawerClosing {
  /** The branch it was closed in (left out = main). */
  branchId?: string | null;
  cashCorrection?: number;
  refundIds?: string[];
  cashRefunded?: number;
  totalRefunded?: number;
  id: string;
  fromUserId: string;
  fromUserLabel: string;
  toUserId: string;
  toUserLabel: string;
  closedAt: string;
  checkoutIds: string[];
  openingId: string | null;
  openingCash: number;
  cashCollected: number;
  totalCollected: number;
  posCollected: number;
  transferCollected: number;
  walletUsed: number;
  jobSales: number;
  expectedCash: number;
  /** null: closed automatically and not counted (yet). */
  countedCash: number | null;
  difference: number | null;
  note: string;
  /** Closed by the nightly drawer check, not by a handover. */
  autoClosed?: boolean;
  reviewStatus?: 'pending' | 'reviewed';
  reviewedBy?: string;
  reviewedByLabel?: string;
  reviewedAt?: string;
  reviewNote?: string;
  coversUntil?: string;
}
export interface DrawerCommand {
  id: string;
  currentPassword: string;
  nextUsername: string;
  nextPassword: string;
  countedCash: number;
  checkoutIds: string[];
  refundIds?: string[];
  openingId: string | null;
  note: string;
}
export interface QuotationLine {
  /** The price list it was priced on (left out = retail). */
  priceList?: string;
  templateInputs?: Record<string, number | string>;
  templateSnapshot?: TemplateSnapshot;
  id: string;
  serviceId: string;
  service: string;
  description: string;
  quantity: number;
  width: number | null;
  height: number | null;
  measurementUnit: string;
  requireSize: boolean;
  discount?: { kind: 'percent' | 'amount'; value: number; reason?: string };
  unitPrice: number;
  grossAmount: number;
  lineDiscount: number;
  orderDiscountShare: number;
  discountAmount: number;
  amount: number;
}
export interface Quotation {
  termsAndConditions?: string;
  id: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  lines: QuotationLine[];
  orderDiscount: { kind: 'percent' | 'amount'; value: number; reason?: string } | null;
  subtotal: number;
  discountTotal: number;
  total: number;
  validUntil: string;
  note: string;
  status: 'open' | 'converted' | 'archived' | 'deleted';
  deletedAt?: string;
  deletedByLabel?: string;
  checkoutId?: string;
  convertedAt?: string;
  convertedByLabel?: string;
  version: number;
  createdBy: string;
  createdByLabel: string;
  createdAt: string;
  modifiedBy: string;
  modifiedByLabel: string;
  modifiedAt: string;
  lastEventId: string;
}
export type QuotationEvent = {
  id: string;
  kind:
    | 'quotation.saved'
    | 'quotation.archived'
    | 'quotation.restored'
    | 'quotation.converted'
    | 'quotation.deleted';
  data: Partial<Quotation> & {
    id: string;
    baseVersion?: number;
    modifiedBy: string;
    modifiedByLabel: string;
    modifiedAt: string;
  };
};
export interface CustomerReminder {
  id: string;
  customerId: string;
  amountOwed: number;
  channel: 'whatsapp' | 'download';
  remindedBy: string;
  remindedByLabel: string;
  remindedAt: string;
  lastEventId: string;
}
export type ReminderEvent = {
  id: string;
  kind: 'customer.reminded';
  data: {
    id: string;
    customerId: string;
    amountOwed: number;
    channel: 'whatsapp' | 'download';
    modifiedBy: string;
    modifiedByLabel: string;
    modifiedAt: string;
  };
};
export interface Ledger {
  /** A report filtered by price list or by whose items: every order, for splitting shared expenses (profit.mjs). */
  allJobs?: Job[];
  unassignedPayouts?: unknown[];
  /** The owner's view with branches: every location's stock quantity. */
  locationStock?: { id: string; materialId: string; location: string; available: number }[];
  /** With branches: stock requests between locations this person works with. */
  stockRequests?: StockRequest[];
  /** The server's stock valuation per location (Actual cost method). */
  /** What this copy was given without (private.visible_ledger), and the costs pricing templates needs. */
  moneyHidden?: { costs: boolean; profit: boolean };
  templateCosts?: { id: string; costing?: Service['costing']; costPrice?: number | null }[];
  stockValues?: {
    id: string;
    location: string;
    materialId: string;
    quantity: number;
    value: number;
    average: number | null;
    restocks: number;
    noCost: number;
  }[];
  /** Late cost adjustments: the part of a late bill for stock already used. */
  lateCosts?: {
    id: string;
    expenseId: string;
    restockId: string;
    materialId: string;
    location: string;
    amount: number;
    at: string;
  }[];
  /** Team work (team.mjs): the Team, assignments and work records. */
  teamPeople?: TeamPerson[];
  jobAssignments?: JobAssignment[];
  workRecords?: WorkRecord[];
  workCorrections?: WorkCorrection[];
  /** Commission terms (pay): only those who set them, and each person their own. */
  teamTerms?: {
    id: string;
    stageRates?: Record<string, StageRate>;
    commission: CommissionTerms | null;
    version: number;
    modifiedAt?: string;
  }[];
  /** Commission paid out or deducted (team-payouts.mjs): pay, so only those who set terms see others'. */
  teamPayouts?: {
    id: string;
    personId: string;
    kind: 'payout' | 'deduction';
    amount: number;
    paidOn: string;
    note: string;
    expenseId?: string;
    balanceBefore?: number;
    recordedByLabel?: string;
    recordedAt?: string;
  }[];
  /** Stock counts (stock-count.mjs) and where each material is kept. */
  stockCounts?: StockCount[];
  materialShelves?: { id: string; shelf: string; modifiedBy?: string; modifiedAt?: string }[];
  /** Partner items: agreement and finished stock on hand (partners.mjs). */
  partnerItems?: PartnerItem[];
  partnerPrices?: PartnerPrice[];
  payees?: Payee[];
  moneyAccounts?: MoneyAccount[];
  accountEntries?: Record<string, any>[];
  /** Repeating expenses waiting to be recorded (Expenses → Repeating). */
  repeatingExpenses?: RepeatingExpense[];
  operationHistory?: Record<string, any>[];
  pricing?: PricingSettings;
  /** A device keeping recent history only: counts and daily totals of the records it dropped. */
  historySummary?: {
    cutoff: string;
    stages: Record<string, number>;
    customerJobs: Record<string, number>;
    daily: Record<string, { sales: number; collected: number; refunded: number }>;
  };
  saleAdjustments: SaleAdjustment[];
  materialWaste: MaterialWaste[];
  expenses: Expense[];
  expenseHistory: ExpenseHistoryEntry[];
  drawerClosings: DrawerClosing[];
  checkouts: CheckoutRecord[];
  quotations: Quotation[];
  reminders: CustomerReminder[];
  services: Service[];
  materialHistory: MaterialHistoryEntry[];
  materials: Material[];
  customers: Customer[];
  jobs: Job[];
  payments: Payment[];
}
export type LedgerEvent =
  | OperationsEvent
  | SupervisedEvent
  | ExpenseEvent
  | CheckoutEvent
  | JobStatusEvent
  | JobMaterialEvent
  | JobExtraMaterialsEvent
  | JobMaterialsCheckEvent
  | JobMaterialCorrectionEvent
  | JobHoldEvent
  | JobHandoverEvent
  | FieldEvent
  | CustomerEvent
  | { id: string; kind: 'job.created'; data: Job }
  | { id: string; kind: 'payment.recorded'; data: Payment }
  | MaterialEvent
  | ServiceEvent
  | QuotationEvent
  | ReminderEvent
  | TeamEvent;
/** Team work (plans/job-assignment.md). An app user's id is their user id. */
export interface TeamPerson {
  id: string;
  name: string;
  role?: string;
  phone?: string;
  branchId?: string | null;
  /** An app user (on the Team automatically), with their rank. */
  member?: boolean;
  userId?: string;
  rank?: number;
  archived?: boolean;
  version?: number;
}
export interface AssignedVendor {
  name: string;
  payeeId?: string;
  cost?: number;
  share?: number;
}
export interface JobAssignment {
  id: string;
  jobId: string;
  /** '' for the whole job. */
  stage: string;
  personIds: string[];
  /** Outsourced: the vendor, its payee, expected cost (kobo) and share (%, empty: all of it). */
  vendor?: AssignedVendor;
  version: number;
  modifiedBy?: string;
  modifiedByLabel?: string;
  modifiedAt?: string;
}
export interface WorkShare {
  personId: string;
  share: number;
}
export type StageRate = { amount: number; basis: 'stage' | 'unit' };
export interface WorkRecord {
  stageRate?: StageRate;
  id: string;
  jobId: string;
  stage: string;
  unit: 'percent' | 'quantity';
  shares: WorkShare[];
  doneAt: string;
  recordedAt: string;
  recordedBy?: string;
  recordedByLabel?: string;
  recordedByRank?: number;
  status: 'recorded' | 'confirmed';
  confirmedBy?: string;
  confirmedByLabel?: string;
  confirmedAt?: string;
  redo?: { responsibleId?: string | null; note?: string };
  vendor?: { name: string; cost: number; payeeId?: string; expenseId?: string; share?: number };
  note?: string;
  auto?: boolean;
  /** Corrections, oldest first: who, when, why, and what it was before. */
  corrections?: {
    at: string;
    by?: string;
    byLabel?: string;
    byRank?: number;
    reason: string;
    approvedBy?: string;
    approvedByLabel?: string;
    alert?: boolean;
    alertFor?: string;
    before?: Record<string, any>;
  }[];
  version: number;
}
export interface CommissionTerms {
  kind: 'none' | 'percent' | 'perJob' | 'perStage' | 'perUnit';
  /** percent: % of value credited; otherwise kobo per job, stage or unit. */
  rate: number;
  /** % of the jobs they sold (sales commission). */
  salesRate?: number;
}
/** A request to correct a work record, for approval. */
export interface WorkCorrection {
  id: string;
  recordId: string;
  jobId: string;
  baseVersion: number;
  changes: Record<string, any>;
  reason: string;
  requestedBy: string;
  requestedByLabel: string;
  requestedByRank: number;
  approverRank: number;
  status: 'pending' | 'approved' | 'declined';
  requestedAt: string;
  decidedByLabel?: string;
  decidedAt?: string;
  note?: string;
  version: number;
}
export type TeamEvent =
  | { id: string; kind: 'team.person_saved'; data: Record<string, any> & { id: string } }
  | { id: string; kind: 'team.assigned'; data: Record<string, any> & { id: string } }
  | { id: string; kind: 'team.work_recorded'; data: Record<string, any> & { id: string } }
  | { id: string; kind: 'team.work_confirmed'; data: Record<string, any> & { id: string } }
  | { id: string; kind: 'team.work_corrected'; data: Record<string, any> & { id: string } }
  | { id: string; kind: 'team.correction_decided'; data: Record<string, any> & { id: string } }
  | { id: string; kind: 'team.terms_set'; data: Record<string, any> & { id: string } };
export interface LocalState {
  /** The cached stock, prices and outbox belong to this one location. */
  cacheBranch?: string;
  syncConflicts?: Record<string, string>;
  /** Changes the server keeps refusing, held for review after a while (sync-refusals.mjs). */
  /** When the server last accepted a change from this device (sync-refusals.mjs). */
  syncAcceptedAt?: string;
  syncRefusals?: Record<string, { count: number; firstAt: string; message: string }>;
  ledger: Ledger;
  pending: LedgerEvent[];
  lastSynced?: string;
  /** Delta sync: the server cursor of the last download, and when the last full download was. */
  syncCursor?: string;
  fullSyncAt?: string;
  lastVerifiedAt?: string;
  /** Set when this device's damaged offline copy was replaced; cleared after the next download. */
  storageRecovered?: string;
  /** Team work changes the server refused (dropped so the rest syncs), with its reason. */
  teamRefused?: { kind: string; jobId?: string; message: string; at: string }[];
}

export interface ExpenseMaterial {
  materialId: string;
  name: string;
  measurementUnit: string;
  quantity: number;
  /** What this material cost, in kobo (Actual cost method): on every line or none. */
  amount?: number;
}
export interface ExpensePayment {
  accountId?: string;
  methodLabel?: string;
  id: string;
  amount: number;
  paidOn: string;
  method: string;
  source: string;
  reference: string;
  /** When it was paid (ISO); older payments have only paidOn. */
  paidAt?: string | null;
  createdBy?: string;
  createdByLabel?: string;
  createdAt?: string;
  corrections?: {
    reason: string;
    correctedBy: string;
    correctedByLabel: string;
    correctedAt: string;
    before: Omit<ExpensePayment, 'corrections'>;
  }[];
  removedAt?: string;
}
export interface Expense {
  payeeId?: string;
  /** The orders (jobs) this expense was for: its cost counts in their profit (profit.mjs). */
  jobIds?: string[];
  /** Restocks this expense is for (delivery, clearance…): its cost joins theirs. */
  restockIds?: string[];
  /** The days this expense covers (profit & loss spreads it by day); none: the day it was incurred. */
  covers?: { from: string; to: string } | null;
  id: string;
  description: string;
  category: string;
  incurredOn: string;
  /** When it happened (ISO); older expenses have only incurredOn. */
  incurredAt?: string | null;
  amount: number;
  payee: string;
  note: string;
  receiptReference: string;
  materials: ExpenseMaterial[];
  payments: ExpensePayment[];
  /** Payments taken off as entered by mistake, with the reason (kept for the audit trail). */
  removedPayments?: ExpensePayment[];
  voided: boolean;
  voidReason: string;
  version: number;
  createdBy: string;
  createdByLabel: string;
  createdAt: string;
  modifiedBy: string;
  modifiedByLabel: string;
  modifiedAt: string;
  lastEventId: string;
}
export interface ExpenseCommand {
  payeeId?: string;
  id: string;
  baseVersion?: number;
  description?: string;
  category?: string;
  incurredOn?: string;
  incurredAt?: string | null;
  amount?: number;
  payee?: string;
  note?: string;
  receiptReference?: string;
  materials?: ExpenseMaterial[];
  payment?: ExpensePayment;
  paymentId?: string;
  remove?: boolean;
  reason?: string;
  stockIds: Record<string, string>;
  modifiedBy: string;
  modifiedByLabel: string;
  modifiedAt: string;
}
export type ExpenseEvent = {
  id: string;
  kind:
    | 'expense.created'
    | 'expense.updated'
    | 'expense.payment_recorded'
    | 'expense.payment_corrected'
    | 'expense.voided';
  data: ExpenseCommand;
};
export interface ExpenseHistoryEntry {
  id: string;
  expenseId: string;
  action: ExpenseEvent['kind'];
  before: Expense | null;
  after: Expense;
  changedBy: string;
  changedByLabel: string;
  changedAt: string;
  event: ExpenseEvent;
}

export interface SupervisedCommand {
  /** A deposit with no job: the customer whose payment is corrected. */
  customerId?: string;
  detailsId?: string;
  paymentEdits?: {
    eventId: string;
    paymentId: string;
    expectedPayment: unknown;
    paymentAmount: number;
    method: string;
    methodLabel: string;
    reference: string;
  }[];
  serviceId?: string;
  serviceVersion?: number;
  unitPrice?: number;
  width?: number | null;
  height?: number | null;
  stockMode?: string;
  stockIds?: Record<string, string>;
  materialVersions?: Record<string, number>;
  /** sale.service_changed: a normal service or a pricing template (service-change.mjs). */
  target?: 'service' | 'template';
  templateInputs?: Record<string, number | string>;
  templateSnapshot?: unknown;
  materialChoice?: unknown;
  paymentId?: string;
  expectedPayment?: unknown;
  paymentAmount?: number;
  reference?: string;
  id?: string;
  jobId?: string;
  materialId?: string;
  baseVersion: number;
  expectedAccount?: string;
  description?: string;
  amount?: number;
  refundAmount?: number;
  method?: string;
  methodLabel?: string;
  paidOn?: string;
  returnQuantity?: number;
  materialVersion?: number;
  stockEventId?: string;
  quantity?: number;
  category?: string;
  /** Choice-of-materials job, after confirmation: the new amount of each material really used. */
  choiceUsages?: { materialId: string; quantity: number }[];
  /** Set when approving a cashier's correction request. */
  requestId?: string;
  requestedBy?: string;
  requestedByLabel?: string;
  reason: string;
  modifiedBy: string;
  modifiedByLabel: string;
  modifiedAt: string;
}
export type SupervisedEvent = {
  id: string;
  kind:
    | 'sale.combined_corrected'
    | 'sale.details_corrected'
    | 'sale.service_changed'
    | 'payment.corrected'
    | 'sale.corrected'
    | 'sale.cancelled'
    | 'sale.refunded'
    | 'material.wasted';
  data: SupervisedCommand;
};
/** A cashier's correction waiting for (or decided by) an Admin, Manager or Developer. */
export interface CorrectionRequest {
  id: string;
  /** The job; null for a deposit with no job (its customer is in event.data). */
  jobId: string | null;
  kind: SupervisedEvent['kind'];
  event: SupervisedEvent;
  reason: string;
  requestedBy: string;
  requestedByLabel: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  decidedBy?: string | null;
  decidedByLabel?: string | null;
  decidedAt?: string | null;
  note?: string | null;
}
export interface SaleAdjustment {
  groupId?: string;
  childIds?: string[];
  affectedJobIds?: string[];
  stockChanges?: { materialId: string; delta: number }[];
  stockMode?: string;
  cashDelta?: number;
  methodDeltas?: Record<string, number>;
  drawerActor?: string | null;
  historicalClosingId?: string | null;
  paymentId?: string | null;
  id: string;
  /** The job it corrected; null for a deposit with no job (filed under the customer). */
  jobId: string | null;
  customerId: string;
  action: string;
  reason: string;
  changedBy: string;
  changedByLabel: string;
  changedAt: string;
  before: Job;
  after: Job;
  creditReleased: number;
  refundAmount: number;
  method?: string;
  methodLabel?: string;
  paidOn?: string;
  returnQuantity: number;
  paymentChanges: { before: Payment; after: Payment }[];
  event: SupervisedEvent;
  drawerClosingId?: string | null;
}
export interface MaterialWaste {
  id: string;
  materialId: string;
  materialName: string;
  measurementUnit: string;
  quantity: number;
  category: string;
  jobId: string | null;
  reason: string;
  changedBy: string;
  changedByLabel: string;
  changedAt: string;
  beforeAvailable: number;
  afterAvailable: number;
  event: SupervisedEvent;
}

export interface Payee extends Omit<Customer, 'creditLimit'> {
  note: string;
  /** A lender's next repayment date ('' or missing: none). */
  repaymentDue?: string;
}
export interface AccountPaymentMethod {
  id: string;
  name: string;
  label: string;
  kind: string;
  enabled: boolean;
  aliases?: string[];
}
export interface MoneyAccount {
  paymentMethods?: AccountPaymentMethod[];
  paymentMethodsVersion?: number;
  importedFromPaymentMethod?: boolean;
  id: string;
  name: string;
  accountType: string;
  openingDate: string;
  openingBalance: number;
  methods: string[];
  /** The branch the account belongs to ('main', 'b-…'), or '*' when shared by all branches. */
  branch?: string;
  archived: boolean;
  /** Hidden (savings): left out of lists, payments and totals; only transfers, for General Managers and above. */
  hidden?: boolean;
  version: number;
  createdAt: string;
  modifiedAt: string;
  modifiedByLabel: string;
}
export type OperationsEvent = {
  id: string;
  kind:
    | 'job.due_changed'
    | 'payee.created'
    | 'payee.updated'
    | 'payee.archived'
    | 'payee.restored'
    | 'account.created'
    | 'account.updated'
    | 'account.archived'
    | 'account.restored'
    | 'account.transferred'
    | 'account.reconciled'
    | 'account.assigned'
    | 'account.money_moved'
    | 'account.entry_corrected'
    | 'account.visibility_changed'
    | 'repeat.created'
    | 'repeat.updated'
    | 'repeat.done';
  data: Record<string, any> & { id: string; modifiedBy: string; modifiedByLabel: string; modifiedAt: string };
};

/** One location asking another for stock (Materials page → Stock requests). */
export interface StockRequest {
  id: string;
  materialId: string;
  from: string;
  to: string;
  quantity: number;
  note: string;
  status: 'pending' | 'sent' | 'declined' | 'cancelled';
  sentQuantity: number | null;
  reply: string;
  requestedBy: string | null;
  requestedByLabel: string;
  requestedAt: string;
  handledByLabel: string | null;
  handledAt: string | null;
}

export interface RepeatingExpense {
  id: string;
  description: string;
  category: string;
  payeeId: string;
  payee: string;
  note: string;
  /** The last amount recorded (a guide: it is checked each time). */
  amount: number;
  every: 'week' | 'month' | 'year';
  nextDue: string;
  anchor: number;
  status: 'active' | 'paused' | 'stopped';
  history: {
    dueOn: string;
    action: 'recorded' | 'skipped';
    expenseId?: string;
    by: string;
    byLabel: string;
    at: string;
  }[];
  version: number;
  modifiedByLabel: string;
  modifiedAt: string;
}

/** A count line: what was counted and when; after finishing, what it found (stock-count.mjs). */
export type StockCountLine = {
  materialId: string;
  counted: number | null;
  countedAt?: string;
  countedBy?: string;
  countedByLabel?: string;
  note?: string;
  expected?: number;
  difference?: number;
  setTo?: number;
  value?: number;
  unitCost?: number;
  stockEventId?: string;
};
export type StockCount = {
  id: string;
  name: string;
  scope: { kind: 'all' | 'shelf' | 'picked'; shelves?: string[]; materialIds?: string[] };
  lines: StockCountLine[];
  status: 'open' | 'finished' | 'cancelled';
  version: number;
  flagged?: boolean;
  createdBy: string;
  createdByLabel: string;
  createdAt: string;
  modifiedBy?: string;
  modifiedByLabel?: string;
  modifiedAt?: string;
  finishedBy?: string;
  finishedByLabel?: string;
  finishedAt?: string;
  cancelledByLabel?: string;
  cancelledAt?: string;
};

/** A partner item (partners.mjs): a service made for one partner, its agreement and stock on hand. */
export type PartnerItem = {
  id: string;
  customerId: string;
  agreedStock: number;
  refillAt: number;
  batchSize: number;
  endRule: 'partnerPays' | 'writeOff' | 'sellToOthers';
  collectRule: 'together' | 'parts';
  refillPrompt: 'ask' | 'auto' | 'never';
  costTiming?: 'used' | 'sold';
  reviewOn?: string | null;
  notes: string;
  design: number;
  oldDesignStock?: number;
  onHand: number;
  status: 'active' | 'ended';
  version: number;
  moves: {
    kind: string;
    quantity?: number;
    planned?: number;
    jobId?: string;
    reason?: string;
    onHand: number;
    at: string;
    byLabel?: string;
  }[];
  createdAt?: string;
  modifiedByLabel?: string;
  modifiedAt?: string;
};

export type PartnerPrice = {
  batchSize?: number;
  id: string;
  version: number;
  customerId: string;
  serviceId: string;
  template: boolean;
  inputs: Record<string, number | string>;
  variantPicks: Record<string, string>;
  price: number;
  ended?: boolean;
};
