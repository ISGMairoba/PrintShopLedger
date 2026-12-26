// Formula names (Pricing Templates section on Services and Products): the name an item goes by in
// pricing formulas. `name` is its cost and `name_price` its selling price. It is separate from the
// cost: an item can have either without the other.
import { formulaNames, keyPattern, parseFormula } from './pricing-formulas.mjs';
import { validCosting } from './pricing-templates.mjs';

/** Every pricing template of the business: the shared ones and each branch's own. */
export function allTemplates(settings) {
  const own = Object.values(settings?.branchSettings ?? {}).flatMap(
    (groups) => /** @type {any} */ (groups)?.pricing?.pricing?.templates ?? [],
  );
  return [...(settings?.pricing?.templates ?? []), ...own];
}

/** @typedef {{ name: string, archived?: boolean }} NamedTemplate */

/**
 * The active templates whose formulas use a formula name (its cost or its selling price).
 * @param {any[] | undefined} templates
 * @param {string} key
 * @returns {NamedTemplate[]}
 */
export function templatesUsing(templates, key) {
  if (!key) return [];
  const wanted = new Set([key, key + '_price']);
  return (templates ?? []).filter(
    (t) =>
      !t.archived &&
      [...(t.computed ?? []), ...(t.expenses ?? [])].some((f) => {
        try {
          return formulaNames(f.expression ?? parseFormula(f.formula)).some((n) => wanted.has(n));
        } catch {
          return false;
        }
      }),
  );
}

/** What typing does to a formula name: lowercase letters, numbers and _. */
export const typedFormulaName = (text) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .slice(0, 40);

/**
 * What is wrong with a formula name, or '' when it can be saved. `was` is the name it has now: a name
 * that active templates use can't be changed or removed, so their formulas keep working.
 * @param {string} key
 * @param {{ services?: any[], templates?: any[], ownId?: string, was?: string, taken?: string[] }} context
 */
export function formulaNameProblem(key, { services = [], templates = [], ownId = '', was = '', taken = [] }) {
  if (was && key !== was) {
    const used = templatesUsing(templates, was);
    if (used.length)
      return `${used.map((t) => t.name).join(', ')} ${used.length === 1 ? 'uses' : 'use'} “${was}”. Change the formulas there first, then this name.`;
  }
  if (!key) return '';
  try {
    if (!keyPattern.test(key)) throw Error('Start with a letter; use lowercase letters, numbers and _.');
    validCosting({ key });
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause);
  }
  const other = services.find((s) => s.id !== ownId && !s.archived && s.costing?.key === key);
  if (other) return `“${key}” is already used by ${other.description}.`;
  if (taken.includes(key)) return `“${key}” is used twice here.`;
  return '';
}

/** An item's costing with this formula name ('' = none), its cost untouched. */
export function withFormulaName(costing, key) {
  const { key: _, ...cost } = costing ?? {};
  const next = { ...(key ? { key } : {}), ...cost };
  return Object.keys(next).length ? next : null;
}
