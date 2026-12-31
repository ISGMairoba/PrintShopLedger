import { HIDDEN_COST, costIsHidden } from './hidden-costs.mjs';
import { moneyPermissions } from './money-rights.mjs';
import { listTemplate, validListRates } from './price-lists.mjs';
import { materialRate, ownBasis, templateCost } from './item-cost.mjs';
import { validSteps } from './workflow-steps.mjs';
import {
  floorDiv,
  keyPattern,
  formulaFunctions,
  parseFormula,
  formulaNames,
  pricedNames,
  formulaText,
  decimal,
  canonical,
  toNumber,
  evaluate,
  round12,
  add,
  sub,
  mul,
  div,
  toStep,
  ZERO,
  ONE,
  HUNDRED,
} from './pricing-formulas.mjs';
// Keep existing imports working while callers migrate to the formula module.
export {
  keyPattern,
  formulaFunctions,
  parseFormula,
  formulaNames,
  formulaText,
  decimal,
  canonical,
  toNumber,
  evaluate,
} from './pricing-formulas.mjs';

// Pricing templates, modelled on Costora. A template has editable variables (what staff enter),
// computed variables (paper, cards, impressions...), expenses (what the job costs) and a pricing
// rule (markup or margin, a minimum, a maximum discount and rounding). Costs come from services and
// products that have a template cost; private ones exist only for templates and are never sold.
//
// Formulas are a small arithmetic grammar evaluated with exact decimals, never JavaScript. Every
// operation is rounded to 12 decimal places, exactly as the server does when it checks the price.

/** @returns {import('./types').PricingSettings} */
export const pricingDefaults = () => ({
  enabled: false,
  maxTemplates: 100,
  auditRanks: [3],
  templates: [],
});
/** The most active templates a business may choose to allow. */
export const TEMPLATE_LIMIT = 500;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reservedNames = new Set(Object.keys(formulaFunctions).map((f) => f.toLowerCase()));
export const variableKinds = ['number', 'options', 'material', 'yesno'];
export const expenseMethods = ['fixed', 'perItem', 'perInput', 'orderInput', 'batch', 'custom'];
export const roundingChoices = [0.01, 1, 5, 10, 50, 100, 500, 1000];

/** An error about one field, so forms can highlight it. `field` is a variable key or 'discount'. */
export class FieldError extends Error {
  constructor(message, field) {
    super(message);
    this.name = 'FieldError';
    this.field = field;
  }
}

// ---------------------------------------------------------------- expense methods (Costora)

/** Read a standard method back from a formula without changing it; otherwise 'custom'. */
export function expenseControls(source, variableKeys) {
  const fallback = { method: 'custom', rate: '100', input: 'quantity', capacity: '25' };
  const keys = new Set(variableKeys);
  try {
    const tree = parseFormula(source);
    const factors = (n) => (n.op === '*' ? [...factors(n.args[0]), ...factors(n.args[1])] : [n]);
    const render = (n) => formulaText(n).replace(/^\((.*)\)$/, '$1');
    const parts = factors(tree);
    const batch = parts.findIndex(
      (n) =>
        n.op === 'CEILING' &&
        n.args.length === 1 &&
        n.args[0].op === '/' &&
        n.args[0].args[0].op === 'name' &&
        n.args[0].args[0].args[0] === 'quantity',
    );
    if (batch >= 0)
      return {
        ...fallback,
        method: 'batch',
        capacity: render(parts[batch].args[0].args[1]),
        rate:
          parts
            .filter((_, i) => i !== batch)
            .map(render)
            .join(' * ') || '1',
      };
    const q = parts.findIndex((n) => n.op === 'name' && n.args[0] === 'quantity');
    const v = parts.findIndex((n) => n.op === 'name' && n.args[0] !== 'quantity' && keys.has(n.args[0]));
    if (q >= 0 && v >= 0)
      return {
        ...fallback,
        method: 'perInput',
        input: parts[v].args[0],
        rate:
          parts
            .filter((_, i) => i !== q && i !== v)
            .map(render)
            .join(' * ') || '1',
      };
    if (q >= 0 && parts.length > 1)
      return {
        ...fallback,
        method: 'perItem',
        rate: parts
          .filter((_, i) => i !== q)
          .map(render)
          .join(' * '),
      };
    if (v >= 0 && parts.length > 1)
      return {
        ...fallback,
        method: 'orderInput',
        input: parts[v].args[0],
        rate: parts
          .filter((_, i) => i !== v)
          .map(render)
          .join(' * '),
      };
    if (!formulaNames(tree).some((name) => keys.has(name) || name === 'quantity'))
      return { ...fallback, method: 'fixed', rate: source.trim() };
  } catch {
    /* fall through */
  }
  return fallback;
}
/** The formula a standard method stands for. */
export function formulaFromControls(c) {
  if (c.method === 'custom') throw Error('Custom formulas are edited directly.');
  if (c.method === 'fixed') return c.rate;
  if (c.method === 'perItem') return `quantity * (${c.rate})`;
  if (c.method === 'perInput') {
    if (!c.input || c.input === 'quantity') throw Error('Choose a variable other than quantity.');
    return `quantity * ${c.input} * (${c.rate})`;
  }
  if (c.method === 'orderInput') return `${c.input} * (${c.rate})`;
  return `CEILING(quantity / (${c.capacity})) * (${c.rate})`;
}

// ---------------------------------------------------------------- validation

const plain = (v, label, max) => {
  if (typeof v !== 'string' || v.trim().length > max || /[\x00-\x1f\x7f]/.test(v))
    throw Error(`${label} must be up to ${max} characters.`);
  return v.trim();
};
const required = (v, label, max) => {
  const t = plain(v ?? '', label, max);
  if (!t) throw Error('Enter ' + label.toLowerCase() + '.');
  return t;
};
/** A variable value: 0 to 1,000,000,000 with up to 6 decimal places. */
const amountOf = (v, label) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1e9 || Math.round(n * 1e6) / 1e6 !== n)
    throw Error(`${label} must be a number from 0 to 1,000,000,000 with up to 6 decimal places.`);
  return n;
};
const percent = (v, label, max) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > max || Math.round(n * 100) / 100 !== n)
    throw Error(`${label} must be from 0 to ${max}, with up to 2 decimal places.`);
  return n;
};

/** A template's tags: up to 10, each up to 30 characters, each once (ignoring capitals). */
export function templateTags(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw Error('Tags must be a list.');
  const out = [];
  for (const raw of value) {
    const tag = plain(raw, 'A tag', 30).replace(/\s+/g, ' ');
    if (tag && !out.some((t) => t.toLowerCase() === tag.toLowerCase())) out.push(tag);
  }
  if (out.length > 10) throw Error('Use at most 10 tags.');
  return out;
}

/**
 * The spelling a template should use for a category or tag already used elsewhere: the same
 * word in other capitals, or the same word with or without a final "s" (Bag and Bags).
 */
export function knownSpelling(text, known) {
  const want = String(text ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!want) return '';
  const base = (s) => s.toLowerCase().replace(/(?<=\w)s$/, '');
  return (
    known.find((k) => k === want) ??
    known.find((k) => k.toLowerCase() === want.toLowerCase()) ??
    known.find((k) => base(k) === base(want)) ??
    want
  );
}

/** Structural checks for one template (no service costs needed). Returns the canonical template. */
export function validateTemplate(t) {
  if (!t || typeof t !== 'object') throw Error('Invalid template.');
  if (
    !uuid.test(t.id) ||
    !Number.isSafeInteger(t.version) ||
    t.version < 1 ||
    typeof t.archived !== 'boolean'
  )
    throw Error('Invalid template identity or version.');
  const name = required(t.name, 'A template name', 100);
  const category = plain(t.category ?? '', 'Category', 50);
  const tags = templateTags(t.tags);
  const description = plain(t.description ?? '', 'Description', 200);
  if (!Array.isArray(t.variables) || t.variables.length < 1 || t.variables.length > 30)
    throw Error('Use 1 to 30 editable variables.');
  if (!Array.isArray(t.computed) || t.computed.length > 100)
    throw Error('Use at most 100 computed variables.');
  if (!Array.isArray(t.expenses) || t.expenses.length < 1 || t.expenses.length > 100)
    throw Error('Add 1 to 100 expenses.');
  const names = new Set();
  const claim = (key, what) => {
    if (typeof key !== 'string' || !keyPattern.test(key))
      throw Error(`${what}: use a name of lowercase letters, numbers and _ (starting with a letter).`);
    if (reservedNames.has(key)) throw Error(`${what}: "${key}" is a formula function name.`);
    if (names.has(key)) throw Error(`The name "${key}" is used twice in this template.`);
    names.add(key);
    return key;
  };
  const variables = t.variables.map((v) => {
    const label = required(v.label, 'A variable label', 80);
    const key = claim(v.key, label);
    if (!variableKinds.includes(v.kind)) throw Error(label + ': choose a variable type.');
    if (key === 'quantity' && v.kind !== 'number') throw Error('Quantity must stay a number.');
    const unit = plain(v.unit ?? '', label + ' unit', 40);
    const clientVisible = v.clientVisible !== false;
    let integer = !!v.integer,
      options = [],
      min,
      max;
    if (v.kind === 'yesno') {
      min = 0;
      max = 1;
      integer = true;
    } else if (v.kind === 'number') {
      min = amountOf(v.min, label + ' minimum');
      max = amountOf(v.max, label + ' maximum');
      if (max < min) throw Error(label + ': the maximum must be at least the minimum.');
    } else {
      if (!Array.isArray(v.options) || !v.options.length || v.options.length > 100)
        throw Error(label + ': add 1 to 100 options.');
      const seen = new Set(),
        services = new Set();
      let none = 0;
      options = v.options.map((o) => {
        const value = amountOf(o.value, label + ' option value');
        if (seen.has(value)) throw Error(label + ': each option needs its own value.');
        seen.add(value);
        const option = { value, label: required(o.label, label + ' option label', 80) };
        if (v.kind === 'material' && o.serviceId == null) {
          // "None" (e.g. No lamination): costs nothing and takes nothing from stock.
          if (++none > 1) throw Error(label + ': only one option can be "none".');
          if (!Number.isInteger(value) || value < 1)
            throw Error(label + ': option values must be whole numbers.');
        } else if (v.kind === 'material') {
          if (!uuid.test(o.serviceId ?? '') || services.has(o.serviceId))
            throw Error(label + ': choose a different costed item for each option.');
          if (!Number.isInteger(value) || value < 1)
            throw Error(label + ': option values must be whole numbers.');
          services.add(o.serviceId);
          option.serviceId = o.serviceId;
        }
        return option;
      });
      if (v.kind === 'material') integer = true;
      if (integer && options.some((o) => !Number.isInteger(o.value)))
        throw Error(label + ': whole numbers only, so option values must be whole.');
      min = Math.min(...options.map((o) => o.value));
      max = Math.max(...options.map((o) => o.value));
    }
    const value = amountOf(v.default, label + ' default');
    if (value < min || value > max || (integer && !Number.isInteger(value)))
      throw Error(`${label}: the default must be ${integer ? 'a whole number ' : ''}from ${min} to ${max}.`);
    if (v.kind === 'options' || v.kind === 'material')
      if (!options.some((o) => o.value === value))
        throw Error(label + ': the default must be one of the options.');
    if (key === 'quantity' && (min <= 0 || max > 1000000))
      throw Error('Quantity must be more than 0 and at most 1,000,000.');
    const out = { key, label, kind: v.kind, unit, default: value, min, max, integer, clientVisible };
    if (options.length) out.options = options;
    return out;
  });
  if (!variables.some((v) => v.key === 'quantity')) throw Error('Keep the quantity variable.');
  for (const v of variables) if (v.kind === 'material') claim(v.key + '_rate', v.label + ' rate');
  const materialKeys = variables.filter((v) => v.kind === 'material').map((v) => v.key);
  const computed = t.computed.map((c) => {
    const label = required(c.label, 'A computed variable name', 80);
    const key = claim(c.key, label);
    const unit = required(c.unit, label + ' unit', 40);
    const formula = required(c.formula, label + ' formula', 1500);
    let expression;
    try {
      expression = parseFormula(formula);
    } catch (cause) {
      throw Error(`${label}: ${cause.message}`);
    }
    // Computed values stay internal unless the owner chooses to show one on client quotes.
    const out = {
      key,
      label,
      unit,
      formula,
      expression,
      stock: null,
      clientVisible: c.clientVisible === true,
    };
    if (c.stock) {
      if (c.stock.variable !== undefined) {
        if (!materialKeys.includes(c.stock.variable))
          throw Error(label + ': choose a material selection variable to take stock from.');
        out.stock = { variable: c.stock.variable };
      } else if (uuid.test(c.stock.serviceId ?? '')) out.stock = { serviceId: c.stock.serviceId };
      else if (uuid.test(c.stock.variantGroup ?? '')) out.stock = { variantGroup: c.stock.variantGroup };
      else throw Error(label + ': choose where its stock comes from.');
    }
    return out;
  });
  const expenses = t.expenses.map((e) => {
    const label = required(e.label, 'An expense name', 80);
    const key = claim(e.key, label);
    const formula = required(e.formula, label + ' formula', 1500);
    let expression;
    try {
      expression = parseFormula(formula);
    } catch (cause) {
      throw Error(`${label}: ${cause.message}`);
    }
    const out = { key, label, formula, expression };
    if (e.calculation) {
      const c = e.calculation;
      if (!expenseMethods.includes(c.method)) throw Error(label + ': choose a calculation method.');
      const calculation = {
        method: c.method,
        rate: plain(String(c.rate ?? ''), label + ' rate', 200),
        input: plain(String(c.input ?? ''), label + ' variable', 40),
        capacity: plain(String(c.capacity ?? ''), label + ' batch size', 40),
      };
      if (
        c.method !== 'custom' &&
        formulaText(parseFormula(formulaFromControls(calculation))) !== formulaText(expression)
      )
        throw Error(label + ': the formula does not match its calculation method.');
      out.calculation = calculation;
    }
    return out;
  });
  // Every name must be defined here or be a service cost; template formulas must not loop.
  const formulas = new Map([...computed, ...expenses].map((x) => [x.key, x]));
  const state = new Map();
  const walk = (key, path) => {
    if (state.get(key) === 'done') return;
    if (state.get(key) === 'active') throw Error('Circular calculation: ' + [...path, key].join(' → '));
    state.set(key, 'active');
    for (const name of formulaNames(formulas.get(key).expression))
      if (formulas.has(name)) walk(name, [...path, key]);
    state.set(key, 'done');
  };
  for (const key of formulas.keys()) walk(key, []);
  const p = t.pricing ?? {};
  if (!['markup', 'margin'].includes(p.method)) throw Error('Choose markup or margin.');
  const rate = percent(p.rate, 'Profit rate', p.method === 'margin' ? 99.99 : 1000);
  const floor = percent(p.floor, 'Minimum profit rate', rate);
  const maxDiscount = percent(p.maxDiscount, 'Maximum discount', 100);
  const rounding = Number(p.rounding);
  if (
    !Number.isFinite(rounding) ||
    rounding < 0.01 ||
    rounding > 100000 ||
    Math.round(rounding * 100) / 100 !== rounding
  )
    throw Error('Round prices to at least ₦0.01, with up to 2 decimal places.');
  // A profit rate per price list (Wholesale…), price-lists.mjs.
  const listRates = validListRates(p.listRates, p.method);
  return {
    id: t.id,
    name,
    category,
    ...(tags.length ? { tags } : {}),
    description,
    version: t.version,
    archived: t.archived,
    // A one-time template built for one job (Custom, plans/custom-service.md): never saved in
    // Business Settings; the job keeps it in its snapshot.
    ...(t.custom === true ? { custom: true } : {}),
    variables,
    computed,
    expenses,
    pricing: { method: p.method, rate, floor, maxDiscount, rounding, ...(listRates ? { listRates } : {}) },
    // Materials added in production and the template's workflow (left off when not used, so older
    // templates stay the same).
    ...(t.production?.extraMaterials || t.production?.workflowId || t.production?.steps
      ? {
          production: {
            ...(t.production.extraMaterials
              ? { extraMaterials: true, costCovered: t.production.costCovered !== false }
              : {}),
            ...(typeof t.production.workflowId === 'string' &&
            /^[0-9a-z-]{8,40}$/i.test(t.production.workflowId)
              ? { workflowId: t.production.workflowId }
              : {}),
            ...(t.production.steps
              ? { steps: validSteps(t.production.steps, `${t.name}: production steps`) }
              : {}),
          },
        }
      : {}),
  };
}
export function validatePricingSettings(input = pricingDefaults()) {
  if (!input || typeof input.enabled !== 'boolean' || !Array.isArray(input.templates))
    throw Error('Pricing needs a switch and a list of templates.');
  const maxTemplates = input.maxTemplates ?? 100;
  if (!Number.isInteger(maxTemplates) || maxTemplates < 1 || maxTemplates > TEMPLATE_LIMIT)
    throw Error(`The template limit must be a whole number from 1 to ${TEMPLATE_LIMIT}.`);
  if (input.templates.length > TEMPLATE_LIMIT)
    throw Error(`A business can keep at most ${TEMPLATE_LIMIT} templates, including archived ones.`);
  if (input.templates.filter((t) => !t.archived).length > maxTemplates)
    throw Error(
      `Your limit is ${maxTemplates} active templates. Archive one or raise the limit in Business Settings.`,
    );
  const ids = new Set(),
    names = new Set();
  const templates = input.templates.map((t) => {
    const out = validateTemplate(t);
    if (ids.has(out.id)) throw Error('Invalid template identity or version.');
    if (!out.archived && names.has(out.name.toLowerCase()))
      throw Error('Use a different name for each template.');
    ids.add(out.id);
    if (!out.archived) names.add(out.name.toLowerCase());
    return out;
  });
  // The money permissions (money-rights.mjs): who sees costs (Managers and above unless set), and,
  // when set, who changes costs and selling prices and who sees profit.
  const rights = Object.fromEntries(
    moneyPermissions
      .filter(({ key }) => key === 'auditRanks' || input[key] !== undefined)
      .map(({ key, label, ranks: able }) => {
        const ranks = input[key] ?? [3];
        if (
          !Array.isArray(ranks) ||
          ranks.some((r) => !able.includes(r)) ||
          new Set(ranks).size !== ranks.length
        )
          throw Error(`Choose which ranks have this permission: ${label}.`);
        return [key, [...ranks].sort()];
      }),
  );
  // Who may build a custom price at a sale or quotation (Admins and above unless set).
  const customRank = input.customRank ?? 2;
  if (![1, 2, 3, 4, 5].includes(customRank)) throw Error('Choose who may build a custom price.');
  return {
    enabled: input.enabled,
    maxTemplates,
    ...rights,
    ...(input.customRank !== undefined ? { customRank } : {}),
    templates,
  };
}

/** Who may build a custom price: the rank set in Business Settings (Admins and above). */
export const customRankOf = (pricing) => pricing?.customRank ?? 2;
/**
 * A one-time template for one job: a fresh copy of a saved template (or a new one), marked custom.
 * The saved template is not changed.
 */
export function customTemplateFrom(template) {
  const copy = structuredClone(template ?? newTemplate());
  return {
    ...copy,
    id: crypto.randomUUID(),
    version: 1,
    archived: false,
    custom: true,
    name: template?.name ? `${template.name} (custom)`.slice(0, 100) : '',
  };
}
/** A custom price kept as a saved template: a new identity, no longer one-time. */
export function savedFromCustom(template, templates = []) {
  const { custom: _c, ...rest } = structuredClone(template);
  const taken = new Set(templates.filter((t) => !t.archived).map((t) => t.name.toLowerCase()));
  let name = rest.name.replace(/ \(custom\)$/, '') || 'Custom price';
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${rest.name.replace(/ \(custom\)$/, '')} ${n}`;
  return { ...rest, id: crypto.randomUUID(), version: 1, archived: false, name: name.slice(0, 100) };
}

// ---------------------------------------------------------------- service costs

const costKeyFrom = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/, '') || 'cost';
/** A unique formula name for a service, e.g. "Art card 300gsm" → art_card_300gsm. */
export function suggestCostKey(description, services, ownId) {
  const base = costKeyFrom(description);
  const taken = new Set(
    services.filter((s) => s.id !== ownId && !s.archived && s.costing?.key).map((s) => s.costing.key),
  );
  let key = reservedNames.has(base) || base === 'quantity' ? base + '_cost' : base,
    n = 2;
  while (taken.has(key)) key = `${base.slice(0, 36)}_${n++}`;
  return key;
}
/**
 * A service's use in templates: none, or { key, amount (kobo), per, unit }. The formula name `key`
 * gives its cost (when it has one); `key_price` gives its selling price.
 */
export function validCosting(input) {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'object') throw Error('Enter the formula name.');
  const key = String(input.key ?? '').trim();
  // A cost needs no formula name (the item is just not named in templates); a name needs no cost.
  if (!key && (input.amount === undefined || input.amount === null)) return null;
  if (
    key &&
    (!keyPattern.test(key) || reservedNames.has(key) || key === 'quantity' || key.endsWith('_price'))
  )
    throw Error(
      'Formula name: use lowercase letters, numbers and _ (not quantity, a function name, or ending in _price).',
    );
  if (input.amount === undefined || input.amount === null) return { key };
  if (!Number.isSafeInteger(input.amount) || input.amount < 0 || input.amount > 100000000000)
    throw Error('Enter the cost, with at most two decimal places.');
  const per = Number(input.per);
  if (!Number.isFinite(per) || per <= 0 || per > 1000000 || Math.round(per * 1000) / 1000 !== per)
    throw Error('Units per cost must be more than 0, with up to 3 decimal places.');
  const unit = plain(String(input.unit ?? ''), 'Bought as', 40);
  if (input.basis !== undefined && input.basis !== null && input.basis !== 'own')
    throw Error('Choose whether the cost is the whole cost or on top of its material.');
  /** @type {{ key?: string, amount: number, per: number, unit?: string, basis?: 'own' }} */
  const out = { ...(key ? { key } : {}), amount: input.amount, per, ...(unit ? { unit } : {}) };
  if (input.basis === 'own') out.basis = 'own';
  return out;
}
/** Whether a service's template use includes a cost (not only a formula name). */
export const hasCost = (costing) => !!costing && costing.amount !== undefined && costing.amount !== null;
/** Naira cost of one consumption unit (12 places). */
export const costRate = (costing) =>
  round12(div({ n: BigInt(costing.amount), d: 100n }, decimal(costing.per)));
/** The unit a service is consumed in: its material's unit, or 'item'. */
export const consumptionUnit = (service, materials) =>
  materials.find((m) => m.id === service.materialId)?.measurementUnit ?? 'item';

// ---------------------------------------------------------------- pricing

const stockCountOf = (ledger, materialId) =>
  ledger.materialHistory
    ?.filter((h) => h.materialId === materialId && h.action === 'material.stock_set')
    .sort((a, b) => Date.parse(b.changedAt) - Date.parse(a.changedAt) || b.id.localeCompare(a.id))[0]?.id ??
  null;

/**
 * Variant picks travel with a line's inputs under this prefix ("@variant:" + computed key → the
 * variant's item id; "" = decide in production). They are kept apart from the template's inputs.
 */
export const VARIANT_PICK = '@variant:';
/** A line's inputs without its variant picks, and the picks by computed key. */
export function splitVariantPicks(supplied = {}) {
  const inputs = {},
    picks = {};
  for (const [key, value] of Object.entries(supplied ?? {}))
    if (key.startsWith(VARIANT_PICK)) picks[key.slice(VARIANT_PICK.length)] = value;
    else inputs[key] = value;
  return { inputs, picks };
}
/** A snapshot's inputs with its variant picks, to edit the line again. */
export const editableInputs = (snapshot) => ({
  ...(snapshot?.inputs ?? {}),
  ...Object.fromEntries(Object.entries(snapshot?.variantPicks ?? {}).map(([k, v]) => [VARIANT_PICK + k, v])),
});
/**
 * The variants of a product that can be sold from stock, in id order (the server uses the same).
 * @param {import('./types').Ledger} ledger
 * @param {string} group
 * @returns {import('./types').Service[]}
 */
export function variantMembers(ledger, group) {
  return ledger.services
    .filter(
      (s) =>
        s.variantGroup === group &&
        !s.archived &&
        s.materialId &&
        ledger.materials.some((m) => m.id === s.materialId && !m.archived),
    )
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
/** "Envelope" for the variant "Envelope — Blue". */
export const productName = (service) =>
  service.variantName && service.description.endsWith(' — ' + service.variantName)
    ? service.description.slice(0, -(' — ' + service.variantName).length)
    : service.description;

/** Check and convert entered values (numbers or text) for every variable. */
export function templateInputs(template, supplied, quantity) {
  /** @type {Record<string, number>} */
  const inputs = {};
  if (
    Object.keys(supplied ?? {}).some(
      (key) => key === 'quantity' || !template.variables.some((v) => v.key === key),
    )
  )
    throw Error('Template variables changed. Review the line.');
  for (const v of template.variables) {
    const raw = v.key === 'quantity' ? quantity : (supplied?.[v.key] ?? v.default);
    const range = `${v.label}: enter ${v.integer ? 'a whole number' : 'a number'} from ${v.min} to ${v.max}.`;
    if (raw === '' || raw === null || raw === undefined)
      throw new FieldError(`${v.label} is required.`, v.key);
    let n;
    try {
      n = amountOf(raw, v.label);
    } catch {
      throw new FieldError(range, v.key);
    }
    if (n < v.min || n > v.max || (v.integer && !Number.isInteger(n))) throw new FieldError(range, v.key);
    if (v.options && !v.options.some((o) => o.value === n))
      throw new FieldError(`${v.label}: choose one of the options.`, v.key);
    if (v.key === 'quantity' && Math.round(n * 1000) / 1000 !== n)
      throw new FieldError('Quantity allows up to three decimal places.', v.key);
    if (v.key !== 'quantity') inputs[v.key] = n;
  }
  return inputs;
}

/**
 * Price a template. Returns the job's snapshot: { template, inputs, references, outputs, expenses,
 * price: { cost, raw, amount (kobo), minimum (kobo) }, stock }. Decimal values are exact text.
 */
export function priceTemplate(ledger, template, supplied, quantity, stockIds = {}) {
  const { inputs: entered, picks } = splitVariantPicks(supplied);
  const inputs = templateInputs(template, entered, quantity);
  for (const [key, value] of Object.entries(picks))
    if (
      typeof value !== 'string' ||
      (value && !uuid.test(value)) ||
      !template.computed.some((c) => c.key === key && c.stock?.variantGroup)
    )
      throw Error('Template variables changed. Review the line.');
  /** @type {Record<string, string>} */
  const variantPicks = {};
  const values = new Map([['quantity', decimal(quantity)]]);
  for (const [k, n] of Object.entries(inputs)) values.set(k, decimal(n));
  const costed = new Map(
    ledger.services.filter((s) => !s.archived && s.costing?.key).map((s) => [s.costing.key, s]),
  );
  const used = new Map();
  // An item without a formula name goes by the value that uses it (<variable>_rate).
  const reference = (service, name) => {
    const key = service.costing?.key ?? name;
    if (costIsHidden(ledger, service)) throw Error(HIDDEN_COST);
    if (!used.has(key)) {
      // Its cost by its method (item-cost.mjs); the server does the same.
      const { rate, unknown } = templateCost(ledger, service, costRate);
      used.set(key, {
        serviceId: service.id,
        key,
        name: service.description,
        version: service.version,
        ...(hasCost(service.costing)
          ? {
              amount: service.costing.amount,
              per: service.costing.per,
              ...(service.costing.unit ? { purchaseUnit: service.costing.unit } : {}),
            }
          : { basis: 'material' }),
        unit: consumptionUnit(service, ledger.materials),
        rate: canonical(rate),
        ...(ownBasis(service.costing)
          ? { basis: 'own', materialRate: canonical(materialRate(ledger, service.materialId)) }
          : {}),
        ...(unknown ? { unknown: true } : {}),
      });
    }
    return used.get(key);
  };
  // Prices counted with PRICE(item, count) also keep the item's packs or quantity ranges.
  const counted = new Set(
    [...template.computed, ...template.expenses].flatMap((f) => pricedNames(f.expression)),
  );
  // A service's selling price in a formula: <formula name>_price, per unit (naira). Items without a
  // fixed selling price are refused rather than counted as ₦0.
  const priceReference = (service, name) => {
    const key = name.slice(0, -6);
    if (service.private)
      throw Error(
        `${service.description} is private (not sold), so it has no selling price. Use its cost: ${key}.`,
      );
    if (service.customPrice)
      throw Error(
        `${service.description} is priced at the sale, so it has no fixed selling price. Give it a template cost and use ${key}.`,
      );
    if (!(service.price > 0))
      throw Error(
        `${service.description} has no selling price. Set its price, or give it a template cost and use ${key}.`,
      );
    if (!used.has(name))
      used.set(name, {
        serviceId: service.id,
        key: name,
        name: service.description,
        version: service.version,
        amount: service.price,
        per: 1,
        unit: consumptionUnit(service, ledger.materials),
        rate: canonical(div({ n: BigInt(service.price), d: 1n }, HUNDRED)),
        kind: 'price',
        ...(counted.has(name) && service.packPrices?.length ? { packPrices: service.packPrices } : {}),
        ...(counted.has(name) && service.priceTiers?.length ? { priceTiers: service.priceTiers } : {}),
      });
    return used.get(name);
  };
  const selected = new Map();
  const choicePrices = new Map();
  for (const v of template.variables)
    if (v.kind === 'material') {
      const option = v.options.find((o) => o.value === inputs[v.key]);
      choicePrices.set(v.key + '_price', option.serviceId);
      // "None": no cost and no stock (the server does the same).
      if (option.serviceId == null) {
        values.set(v.key + '_rate', decimal('0'));
        continue;
      }
      const service = ledger.services.find((s) => s.id === option.serviceId && !s.archived);
      if (!service)
        throw new FieldError(
          `${v.label}: ${option.label} is no longer available. Review the template.`,
          v.key,
        );
      selected.set(v.key, service);
      // An item with no known cost at all counts as 0, with no reference: the profit is incomplete
      // (snapshotUnknownCosts), and the template editor warns about it.
      if (costIsHidden(ledger, service)) throw Error(HIDDEN_COST);
      const nothing = !hasCost(service.costing) && templateCost(ledger, service, costRate).unknown;
      values.set(v.key + '_rate', decimal(nothing ? '0' : reference(service, v.key + '_rate').rate));
    }
  const formulas = new Map([...template.computed, ...template.expenses].map((x) => [x.key, x]));
  // Every cost a formula names is looked up first (the server does the same), even in unused IF branches.
  for (const f of formulas.values())
    for (const name of formulaNames(f.expression)) {
      if (values.has(name) || formulas.has(name)) continue;
      const service = costed.get(name);
      if (service) {
        // Nothing to go on at all: most likely its selling price was meant. An item on a material whose
        // cost is not known yet still prices (at 0, marked unknown), so sales go on.
        if (costIsHidden(ledger, service)) throw Error(HIDDEN_COST);
        if (!hasCost(service.costing) && !service.materialId)
          throw Error(
            `${service.description} has no template cost. Use ${name}_price for its selling price.`,
          );
        values.set(name, decimal(reference(service, name).rate));
        continue;
      }
      const key = name.slice(0, -6);
      const fixed = name.endsWith('_price') ? costed.get(key) : null;
      const choice = choicePrices.has(name);
      if (choice && fixed && fixed.id !== choicePrices.get(name))
        throw Error(`Rename the choice "${key}". An item uses the same formula name.`);
      if (choice && !choicePrices.get(name)) {
        values.set(name, ZERO);
        continue;
      }
      const priced = choice ? selected.get(key) : fixed;
      if (!priced)
        throw Error(`Unknown value "${name}". Check the template or the formula name on its item.`);
      values.set(name, decimal(priceReference(priced, name).rate));
    }
  const active = new Set();
  /** @type {((name: string) => any) & { priceOf?: (name: string) => any }} */
  const resolve = (name) => {
    if (values.has(name)) return values.get(name);
    const f = formulas.get(name);
    if (f) {
      if (active.has(name)) throw Error('Circular calculation: ' + name);
      active.add(name);
      const x = evaluate(f.expression, resolve);
      active.delete(name);
      values.set(name, x);
      return x;
    }
    throw Error(`Unknown value "${name}".`);
  };
  resolve.priceOf = (name) => {
    if (choicePrices.has(name) && !choicePrices.get(name)) return { amount: 0 };
    return used.get(name)?.kind === 'price' ? used.get(name) : undefined;
  };
  const outputs = template.computed.map((c) => {
    const x = resolve(c.key);
    if (x.n < 0n) throw Error(c.label + ' cannot be negative.');
    return { key: c.key, label: c.label, unit: c.unit, value: canonical(x) };
  });
  const expenses = template.expenses.map((e) => {
    const x = resolve(e.key);
    if (x.n < 0n) throw Error(e.label + ' cannot be negative. Use a discount instead.');
    return { key: e.key, label: e.label, amount: canonical(x) };
  });
  const cost = template.expenses.reduce((sum, e) => add(sum, values.get(e.key)), ZERO);
  const p = template.pricing;
  const r = div(decimal(p.rate), HUNDRED),
    f = div(decimal(p.floor), HUNDRED);
  const markup = p.method === 'markup';
  const raw = round12(markup ? mul(cost, add(ONE, r)) : div(cost, sub(ONE, r)));
  const minimum = round12(markup ? mul(cost, add(ONE, f)) : div(cost, sub(ONE, f)));
  const step = decimal(p.rounding);
  const kobo = mul(toStep(raw, step, true), HUNDRED);
  const amount = Number(kobo.n / kobo.d);
  const minimumKobo = Number(toStep(mul(minimum, HUNDRED), ONE, true).n);
  if (amount > 100000000000) throw Error('Template price exceeds the supported range.');
  // Computed variables linked to stock take their quantity out of a material at checkout.
  const stock = [];
  const choices = [];
  for (const c of template.computed) {
    if (!c.stock) continue;
    let service;
    if (c.stock.variantGroup) {
      // A product with variants: the variant picked at checkout, or a choice of the variants'
      // stock items confirmed in production.
      const members = variantMembers(ledger, c.stock.variantGroup);
      if (!members.length)
        throw Error(`${c.label}: its product is no longer available. Review the template.`);
      const pick = picks[c.key];
      if (pick) {
        service = members.find((s) => s.id === pick);
        if (!service) throw new FieldError(`${c.label}: choose an available variant.`, VARIANT_PICK + c.key);
        variantPicks[c.key] = pick;
      } else {
        const x = values.get(c.key);
        const work = Number(floorDiv(2n * x.n * 1000n + x.d, 2n * x.d)) / 1000;
        if (work === 0) continue;
        const entry = choices.find((ch) => ch.serviceId === c.stock.variantGroup);
        if (entry) {
          entry.work = Math.round((entry.work + work) * 1000) / 1000;
          continue;
        }
        choices.push({
          serviceId: c.stock.variantGroup,
          name: productName(members[0]),
          options: members.map((m) => m.materialId),
          confirmStage: members[0].confirmStage ?? 'Printing',
          unit: ledger.materials.find((m) => m.id === members[0].materialId)?.measurementUnit ?? 'item',
          work,
        });
        continue;
      }
    } else if (c.stock.variable && !selected.has(c.stock.variable)) continue;
    else
      service = c.stock.variable
        ? selected.get(c.stock.variable)
        : ledger.services.find((s) => s.id === c.stock.serviceId && !s.archived);
    if (!service) throw Error(`${c.label}: its stock item is no longer available. Review the template.`);
    if (service.materialId === null) {
      // A choice of materials: nothing is taken now. The job asks which material(s) were used for
      // each such item when it passes the confirmation stage.
      if (!service.materialOptions?.length) continue;
      const x = values.get(c.key);
      const work = Number(floorDiv(2n * x.n * 1000n + x.d, 2n * x.d)) / 1000;
      if (work === 0) continue;
      const entry = choices.find((ch) => ch.serviceId === service.id);
      if (entry) {
        entry.work = Math.round((entry.work + work) * 1000) / 1000;
        continue;
      }
      const first = ledger.materials.find((m) => m.id === service.materialOptions[0]);
      choices.push({
        serviceId: service.id,
        name: service.description,
        options: [...service.materialOptions],
        confirmStage: service.confirmStage ?? 'Printing',
        unit: first?.measurementUnit ?? 'item',
        work,
      });
      continue;
    }
    const material = ledger.materials.find((m) => m.id === service.materialId && !m.archived);
    if (!material) throw Error(`${c.label}: the material for ${service.description} is unavailable.`);
    const x = values.get(c.key);
    const needed = Number(floorDiv(2n * x.n * 1000n + x.d, 2n * x.d)) / 1000;
    if (needed === 0) continue;
    const entry = stock.find((s) => s.materialId === material.id);
    if (entry) entry.quantity = Math.round((entry.quantity + needed) * 1000) / 1000;
    else {
      const stockEventId = stockIds[material.id] ?? crypto.randomUUID();
      if (!uuid.test(stockEventId)) throw Error('Invalid stock identity.');
      stock.push({
        materialId: material.id,
        serviceId: service.id,
        name: material.name,
        unit: material.measurementUnit,
        quantity: needed,
        stockEventId,
        stockCountEventId: stockCountOf(ledger, material.id),
      });
    }
  }
  if (stock.some((s) => s.quantity > 1000000000000) || choices.some((ch) => ch.work > 1000000000000))
    throw Error('Material usage is outside the supported range.');
  return {
    template,
    inputs,
    references: [...used.values()].sort((a, b) => (a.key < b.key ? -1 : 1)),
    outputs,
    expenses,
    price: { cost: canonical(cost), raw: canonical(raw), amount, minimum: minimumKobo },
    stock,
    ...(choices.length ? { choices } : {}),
    ...(Object.keys(variantPicks).length ? { variantPicks } : {}),
  };
}

/**
 * The costs a template job was priced without, which make its profit incomplete: items whose cost was
 * not known. A part that was not chosen or not used (a "none" option, an unused IF branch, a zero
 * quantity) does not count, and neither does a cost known to be ₦0. Works on saved snapshots, so jobs
 * keep the answer they were sold with.
 * @returns {{ serviceId: string, name: string }[]}
 */
export function snapshotUnknownCosts(snapshot, quantity) {
  const t = snapshot?.template;
  if (!t?.variables) return [];
  const refs = (snapshot.references ?? []).filter((r) => r.kind !== 'price');
  /** @type {{ serviceId: string, name: string, values: string[], chosen: boolean }[]} */
  const doubtful = refs
    .filter((r) => r.unknown)
    .map((r) => ({ serviceId: r.serviceId, name: r.name, values: [r.key], chosen: false }));
  const chosen = new Map();
  for (const v of t.variables) {
    if (v.kind !== 'material') continue;
    const option = v.options?.find((o) => o.value === snapshot.inputs?.[v.key]);
    if (!option?.serviceId) continue;
    chosen.set(v.key + '_rate', option.serviceId);
    const known = doubtful.find((d) => d.serviceId === option.serviceId);
    if (known) known.values.push(v.key + '_rate');
    else if (!refs.some((r) => r.serviceId === option.serviceId))
      doubtful.push({
        serviceId: option.serviceId,
        name: option.label,
        values: [v.key + '_rate'],
        chosen: true,
      });
  }
  if (!doubtful.length) return [];
  const formulas = new Map(
    [...t.computed, ...t.expenses].map((f) => [f.key, f.expression ?? parseFormula(f.formula)]),
  );
  const named = new Set([...formulas.values()].flatMap((x) => formulaNames(x)));
  // Trace the selected expression paths. A trial amount can miss a dependency under a
  // minimum charge, rounding or a conditional threshold. Only a known zero can cancel a factor.
  const used = new Set();
  try {
    const values = new Map([['quantity', decimal(quantity)]]);
    for (const [k, n] of Object.entries(snapshot.inputs ?? {})) values.set(k, decimal(n));
    const emptyPrices = new Set();
    for (const v of t.variables) {
      if (v.kind !== 'material') continue;
      values.set(v.key + '_rate', ZERO);
      if (!chosen.has(v.key + '_rate')) {
        emptyPrices.add(v.key + '_price');
        values.set(v.key + '_price', ZERO);
      }
    }
    for (const r of snapshot.references ?? []) {
      values.set(r.key, decimal(r.rate));
      for (const [name, id] of chosen)
        if (id === r.serviceId && r.kind !== 'price') values.set(name, decimal(r.rate));
    }
    /** @type {((name: string) => any) & { priceOf?: (name: string) => any }} */
    const resolve = (name) => {
      if (values.has(name)) return values.get(name);
      if (!formulas.has(name)) throw Error(`Unknown value "${name}".`);
      const x = evaluate(formulas.get(name), resolve);
      values.set(name, x);
      return x;
    };
    resolve.priceOf = (name) =>
      emptyPrices.has(name)
        ? { amount: 0 }
        : snapshot.references?.find((r) => r.key === name && r.kind === 'price');
    const uncertain = new Set(doubtful.flatMap((d) => d.values));
    const seen = new Map();
    const trace = (node) => {
      const { op, args } = node;
      if (op === 'number') return new Set();
      if (op === 'name') {
        const name = args[0];
        if (uncertain.has(name)) return new Set([name]);
        if (!formulas.has(name)) return new Set();
        if (seen.has(name)) return seen.get(name);
        seen.set(name, new Set());
        const result = trace(formulas.get(name));
        seen.set(name, result);
        return result;
      }
      if (op === 'IF') {
        const condition = trace(args[0]);
        const branch = evaluate(args[0], resolve).n === 0n ? 2 : 1;
        return new Set([...condition, ...trace(args[branch])]);
      }
      if (op === 'PRICE' || op === 'UNITPRICE') return trace(args[1]);
      const parts = args.map(trace);
      if (op === '*' && parts.some((part, index) => !part.size && evaluate(args[index], resolve).n === 0n))
        return new Set();
      return new Set(parts.flatMap((part) => [...part]));
    };
    for (const expense of t.expenses) {
      for (const key of trace(formulas.get(expense.key))) used.add(key);
    }
  } catch {
    // A legacy expression that cannot be replayed cannot establish complete profit.
    for (const d of doubtful) for (const key of d.values) used.add(key);
  }
  const matters = (d) =>
    (d.chosen && !d.values.some((name) => named.has(name))) || d.values.some((name) => used.has(name));
  return doubtful.filter(matters).map(({ serviceId, name }) => ({ serviceId, name }));
}
/** Whether a template job's cost (so its profit) leaves something out. */
export const costIncomplete = (snapshot, quantity) => snapshotUnknownCosts(snapshot, quantity).length > 0;

/** Find an active template for a line, or the snapshot's own template when replaying history. */
function lineTemplate(ledger, line) {
  const pricing = ledger.pricing;
  // A custom price: the line's own one-time template (or its snapshot's, when it comes back).
  const custom =
    line.customTemplate ?? (line.templateSnapshot?.template?.custom ? line.templateSnapshot.template : null);
  const raw = custom
    ? custom
    : pricing
      ? pricing.templates.find((t) => t.id === line.serviceId && !t.archived)
      : line.templateSnapshot?.template;
  if (!raw || (pricing && !pricing.enabled))
    throw Error('This pricing template is unavailable. Review the line.');
  return validateTemplate(raw);
}
/** Template line fields for checkout and quotations. */
export function quoteTemplate(ledger, line) {
  // On a price list: the template's profit rate for that list, when it has one (a custom price
  // keeps its own). The snapshot says which list it was priced on.
  const list = typeof line.priceList === 'string' ? line.priceList : '';
  const own = lineTemplate(ledger, line);
  const template = list && !own.custom ? listTemplate(own, list) : own;
  const stockIds =
    line.templateStockIds ??
    Object.fromEntries((line.templateSnapshot?.stock ?? []).map((s) => [s.materialId, s.stockEventId]));
  const snapshot = priceTemplate(
    ledger,
    template,
    // Lines that only carry the template's inputs keep the variants their snapshot picked.
    line.templateInputs && Object.keys(line.templateInputs).some((k) => k.startsWith(VARIANT_PICK))
      ? line.templateInputs
      : { ...editableInputs(line.templateSnapshot), ...(line.templateInputs ?? {}) },
    line.quantity,
    stockIds,
  );
  if (list) snapshot.priceList = list;
  const amount = snapshot.price.amount;
  const qUnits = BigInt(Math.round(Number(line.quantity) * 1000));
  return {
    amount,
    service: template.name,
    serviceVersion: template.version,
    unitPrice: Number((BigInt(amount) * 1000n + qUnits / 2n) / qUnits),
    materialId: null,
    materialNeeded: 0,
    requireSize: false,
    measurementUnit: 'item',
    width: null,
    height: null,
    templateInputs: snapshot.inputs,
    templateSnapshot: snapshot,
    // The job confirms its material(s) in production, like a choice-of-materials item sold alone.
    ...(snapshot.choices ? { materialChoice: templateMaterialChoice(snapshot.choices) } : {}),
  };
}
/**
 * The materialChoice of a template job. One choice item: as for the item sold alone. Several:
 * every linked material (once each, though items may share one), the first item's confirmation
 * stage, and one group per item, each confirmed separately. The server builds the same (apply_checkout_event).
 */
export function templateMaterialChoice(choices) {
  const [first] = choices;
  if (choices.length === 1)
    return { options: first.options, confirmStage: first.confirmStage, work: first.work };
  return {
    options: [...new Set(choices.flatMap((c) => c.options))], // a material shared by items listed once
    confirmStage: first.confirmStage,
    work: Math.round(choices.reduce((n, c) => n + c.work * 1000, 0)) / 1000,
    groups: choices.map((c) => ({ name: c.name, options: c.options, unit: c.unit, work: c.work })),
  };
}
/** The deepest discount (%) the minimum profit allows, rounded down to 2 places (Costora). */
export function policyDiscountLimit(p) {
  const rate = p.rate / 100,
    floor = p.floor / 100;
  if (floor >= rate) return 0;
  const keep = p.method === 'markup' ? (1 + floor) / (1 + rate) : (1 - rate) / (1 - floor);
  return Math.floor((1 - keep) * 10000 + 1e-9) / 100;
}
/** The discount staff can actually give: the lower of the maximum and the minimum-profit limit. */
export const discountCeiling = (p) => Math.min(p.maxDiscount, policyDiscountLimit(p));
/** After discounts: a template job may not go below its minimum price or past its maximum discount. */
export function checkTemplateDiscount(job, policy = null) {
  // Flat-discount permission is granted only to Admin and higher by discountPolicy.
  if (policy?.canFlat) return;
  const s = job.templateSnapshot;
  if (!s) return;
  const gross = job.partnerPriceId ? (job.grossAmount ?? job.amount) : s.price.amount;
  if (job.partnerPriceId && job.amount === gross) return;
  const off = gross - job.amount;
  if (off > Math.ceil((gross * s.template.pricing.maxDiscount) / 100))
    throw Error(
      `${job.description}: the most discount allowed on ${s.template.name} is ${s.template.pricing.maxDiscount}%.`,
    );
  if (job.amount < s.price.minimum)
    throw Error(
      `${job.description}: this discount takes ${s.template.name} below its minimum ${s.template.pricing.floor}% ${s.template.pricing.method}. Reduce the discount.`,
    );
}

/** Cost impact when management overrides a template's item-specific protection. */
export function templateDiscountImpact(job) {
  const s = job.templateSnapshot;
  if (!s) return null;
  const gross = job.partnerPriceId ? (job.grossAmount ?? job.amount) : s.price.amount;
  if (job.partnerPriceId && job.amount === gross) return null;
  const off = gross - job.amount;
  if (off <= Math.ceil((gross * s.template.pricing.maxDiscount) / 100) && job.amount >= s.price.minimum)
    return null;
  const cost = Math.round(Number(s.price.cost) * 100);
  return { name: s.template.name, amount: job.amount, cost, profit: job.amount - cost };
}

// ---------------------------------------------------------------- display helpers

export const templateDefaults = (t) =>
  Object.fromEntries(t.variables.filter((v) => v.key !== 'quantity').map((v) => [v.key, v.default]));
/** How a variable's value reads: its option label, Yes/No, or the number with its unit. */
export function valueLabel(v, value) {
  if (!v) return String(value);
  const n = Number(value);
  const option = v.options?.find((o) => o.value === n);
  if (option) return option.label;
  if (v.kind === 'yesno') return n ? 'Yes' : 'No';
  return `${n.toLocaleString('en-NG', { maximumFractionDigits: 6 })}${v.unit ? ' ' + v.unit : ''}`;
}
/** Customer-safe details: only variables marked to show on the client quote. Never costs. */
export function clientSpecs(snapshot, quantity) {
  return [
    ...snapshot.template.variables
      .filter((v) => v.clientVisible !== false)
      .map((v) => ({
        label: v.label,
        value: valueLabel(v, v.key === 'quantity' ? quantity : snapshot.inputs[v.key]),
      })),
    ...computedSpecs(snapshot.template, snapshot.outputs, true),
  ];
}
/** Computed values as label and value; only the client-visible ones when `clientOnly`. */
export function computedSpecs(template, outputs = [], clientOnly = false) {
  return template.computed
    .filter((c) => !clientOnly || c.clientVisible === true)
    .map((c) => {
      const o = outputs.find((x) => x.key === c.key);
      return o
        ? {
            label: c.label,
            value: `${Number(o.value).toLocaleString('en-NG', { maximumFractionDigits: 6 })} ${c.unit}`,
          }
        : null;
    })
    .filter(Boolean);
}
/** A snapshot's value for a name (for showing formulas with their numbers). */
export function snapshotValue(snapshot, quantity, name) {
  if (name === 'quantity') return String(quantity);
  if (name in snapshot.inputs) return String(snapshot.inputs[name]);
  const found =
    snapshot.outputs.find((o) => o.key === name)?.value ??
    snapshot.expenses.find((e) => e.key === name)?.amount ??
    snapshot.references.find((r) => r.key === name)?.rate;
  if (found !== undefined) return found;
  if (name.endsWith('_price')) {
    const v = snapshot.template.variables.find((x) => x.key === name.slice(0, -6) && x.kind === 'material');
    if (v?.options?.some((o) => o.value === snapshot.inputs[v.key] && !o.serviceId)) return '0';
  }
  if (name.endsWith('_rate')) {
    const v = snapshot.template.variables.find((x) => x.key === name.slice(0, -5) && x.kind === 'material');
    const option = v?.options?.find((o) => o.value === snapshot.inputs[v.key]);
    const ref = snapshot.references.find((r) => r.serviceId === option?.serviceId && r.kind !== 'price');
    if (ref) return ref.rate;
    if (option) return '0';
  }
  return name;
}
export const explainFormula = (formula, valueOf) =>
  formula.replace(/\b[a-z][a-z0-9_]*\b/g, (name) => valueOf(name));

/** Every combination of the chosen values (at most 100), for comparing options. */
export function scenarioInputs(template, base, vary) {
  let count = 1;
  const lists = Object.entries(vary).map(([key, items]) => {
    if (!template.variables.some((v) => v.key === key)) throw Error('Choose a variable from this template.');
    const unique = [
      ...new Set(
        items
          .map((x) => String(x).trim())
          .filter(Boolean)
          .map((x) => canonical(x)),
      ),
    ];
    if (!unique.length) throw Error('Enter at least one value for each option set.');
    count *= unique.length;
    if (count > 100) throw Error('Compare at most 100 combinations.');
    return [key, unique];
  });
  return lists.reduce(
    (rows, [key, items]) => rows.flatMap((row) => items.map((value) => ({ ...row, [key]: Number(value) }))),
    [{ ...base }],
  );
}
/** Group rows by a key, keeping the order they were asked for. */
export function groupRows(rows, keyFor) {
  if (!keyFor) return [{ key: '', rows }];
  const groups = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups].map(([key, rows]) => ({ key, rows }));
}

/** A blank template: quantity and one expense. */
export function newTemplate() {
  return {
    id: crypto.randomUUID(),
    version: 1,
    archived: false,
    name: '',
    category: '',
    description: '',
    variables: [
      {
        key: 'quantity',
        label: 'Quantity',
        kind: 'number',
        unit: 'items',
        default: 1,
        min: 1,
        max: 100000,
        integer: true,
        clientVisible: true,
      },
    ],
    computed: [],
    expenses: [
      {
        key: 'expense_1',
        label: 'Production',
        formula: 'quantity * (100)',
        calculation: { method: 'perItem', rate: '100', input: 'quantity', capacity: '25' },
      },
    ],
    pricing: { method: 'markup', rate: 30, floor: 20, maxDiscount: 5, rounding: 100 },
  };
}
/** Warnings for a template against today's costs, by trying its default values. */
export function templateProblem(ledger, template) {
  try {
    const t = validateTemplate(template);
    const q = t.variables.find((v) => v.key === 'quantity').default;
    priceTemplate(ledger, t, templateDefaults(t), q);
    return '';
  } catch (cause) {
    return cause instanceof Error ? cause.message : 'This template cannot be priced.';
  }
}

/** Receipt and quotation lines: the client-visible details other than quantity, e.g. "Inner paper: 80 gsm". */
export const templateSpecLines = (job) =>
  job?.templateSnapshot
    ? job.templateSnapshot.template.variables
        .filter((v) => v.clientVisible !== false && v.key !== 'quantity')
        .map((v) => `${v.label}: ${valueLabel(v, job.templateSnapshot.inputs[v.key])}`)
        .concat(
          computedSpecs(job.templateSnapshot.template, job.templateSnapshot.outputs, true).map(
            (s) => `${s.label}: ${s.value}`,
          ),
        )
        // The variant picked for an item (e.g. "Envelopes: Envelope — Blue").
        .concat(
          Object.entries(job.templateSnapshot.variantPicks ?? {}).flatMap(([key, serviceId]) => {
            const item = job.templateSnapshot.template.computed.find((c) => c.key === key);
            const stock = job.templateSnapshot.stock.find((x) => x.serviceId === serviceId);
            return item && stock ? [`${item.label}: ${stock.name}`] : [];
          }),
        )
    : [];

const QUANTITY_LADDER = [
  1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000,
];
/**
 * Quantities to compare: the one being priced, then where the price of a material used changes
 * (its quantity tiers and packs), then the usual print-run steps above it. At most five, in order,
 * within the quantity's allowed range.
 * @param {number} quantity
 * @param {{ min?: number, max?: number } | undefined} limits the template's quantity variable
 * @param {{ priceTiers?: { from: number }[], packPrices?: { quantity: number }[] }[]} services used by the template
 */
export function suggestQuantities(quantity, limits = {}, services = []) {
  const q = Number(quantity) > 0 ? Number(quantity) : 1;
  const min = limits?.min ?? 1,
    max = limits?.max ?? 100000;
  const tiers = services.flatMap((s) => [
    ...(s.priceTiers ?? []).map((t) => t.from),
    ...(s.packPrices ?? []).map((p) => p.quantity),
  ]);
  const above = (list) => list.filter((n) => Number.isFinite(n) && n > q && n >= min && n <= max);
  const picked = [...new Set(above(tiers))].sort((a, b) => a - b).slice(0, 3);
  for (const n of above(QUANTITY_LADDER)) {
    if (picked.length >= 4) break;
    // Skip a step too close to one already chosen (e.g. 20 next to 25).
    if ([q, ...picked].some((p) => n < p * 1.5 && n > p / 1.5)) continue;
    picked.push(n);
  }
  return [q, ...picked.sort((a, b) => a - b)];
}

/**
 * An item's cost per unit as formulas get it, for showing: { rate, unknown }. rate is null when nothing
 * about its cost is known.
 * @param {any} ledger
 * @param {any} service
 * @returns {{ rate: string | null, unknown: boolean }}
 */
export function itemTemplateCost(ledger, service) {
  const { rate, unknown } = templateCost(ledger, service, costRate);
  const text = canonical(rate);
  return { rate: unknown && Number(text) === 0 ? null : text, unknown };
}
