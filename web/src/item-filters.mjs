// Products and services pages: filter by category, tags and type (owner, 26 Dec 2026).
// The choice is remembered on this device, per user, business, branch and page.

/** The categories and tags in use, alphabetical. */
export function itemFilterChoices(services) {
  // Once each, whatever the letter case ("Bags" and "bags" are one category).
  const sort = (list) =>
    [...new Map(list.filter(Boolean).map((x) => [x.toLowerCase(), x])).values()].sort((a, b) =>
      a.localeCompare(b),
    );
  return {
    categories: sort(services.map((s) => (s.category ?? '').trim())),
    tags: sort(services.flatMap((s) => s.tags ?? []).map((t) => String(t).trim())),
  };
}

/** What kind of item it is, for the Type filter. */
export function itemType(service) {
  if (service.private) return 'private';
  if (service.materialId || service.materialOptions?.length) return 'stock';
  return 'service';
}
export const itemTypeLabels = { service: 'No stock', stock: 'Takes stock', private: 'Private cost' };

/**
 * Whether an item passes the filters. Category '' = any, '-' = none; tags: every chosen tag must be
 * on the item; type '' = any.
 * @param {{ category?: string | null, tags?: string[], materialId?: string | null, materialOptions?: string[], private?: boolean }} service
 * @param {{ category?: string, tags?: string[], type?: string }} [filters]
 */
export function passesItemFilters(service, { category = '', tags = [], type = '' } = {}) {
  const own = (service.category ?? '').trim();
  if (category === '-' ? own !== '' : category && own.toLowerCase() !== category.toLowerCase()) return false;
  const itemTags = (service.tags ?? []).map((t) => String(t).trim().toLowerCase());
  if (tags.some((t) => !itemTags.includes(t.toLowerCase()))) return false;
  if (type && itemType(service) !== type) return false;
  return true;
}

/** Search words also match an item's category and tags. */
export const categoryAndTags = (service) => `${service.category ?? ''} ${(service.tags ?? []).join(' ')}`;

/**
 * The remembered filters as they can still be used: a tag or category that was renamed or deleted is
 * left out (it would hide everything), and one whose letter case changed follows the new spelling.
 * The same object comes back when nothing had to change.
 */
export function usableFilters(services, filters) {
  const { categories, tags } = itemFilterChoices(services);
  const find = (list, x) => list.find((y) => y.toLowerCase() === x.toLowerCase());
  const chosen = [...new Set(filters.tags.map((t) => find(tags, t)).filter(Boolean))];
  const category =
    filters.category === '-'
      ? services.some((s) => !(s.category ?? '').trim())
        ? '-'
        : ''
      : filters.category
        ? (find(categories, filters.category) ?? '')
        : '';
  return category === filters.category && JSON.stringify(chosen) === JSON.stringify(filters.tags)
    ? filters
    : { ...filters, category, tags: chosen };
}
/** Choose a tag, or take it off when it is chosen. */
export const toggleTag = (tags, tag) =>
  tags.some((t) => t.toLowerCase() === tag.toLowerCase())
    ? tags.filter((t) => t.toLowerCase() !== tag.toLowerCase())
    : [...tags, tag];

// Remembered on this device for each user, business, branch and page.
// scope: `<user>:<business>:<branch>`.
const key = (page, scope) => `psl:item-filters:v2:${scope}:${page}`;
export function rememberedFilters(page, scope = '') {
  try {
    const saved = JSON.parse(localStorage.getItem(key(page, scope)) ?? 'null');
    if (saved && typeof saved === 'object')
      return {
        category: typeof saved.category === 'string' ? saved.category : '',
        tags: Array.isArray(saved.tags) ? saved.tags.filter((t) => typeof t === 'string') : [],
        type: typeof saved.type === 'string' ? saved.type : '',
      };
  } catch {
    // No storage here, or an old value: start with no filters.
  }
  return { category: '', tags: [], type: '' };
}
export function rememberFilters(page, filters, scope = '') {
  try {
    // The first version kept one choice for everyone on the device.
    localStorage.removeItem(`psl:item-filters:${page}`);
    if (filters.category || filters.tags.length || filters.type)
      localStorage.setItem(key(page, scope), JSON.stringify(filters));
    else localStorage.removeItem(key(page, scope));
  } catch {
    // Not kept on this device; the filters still work.
  }
}
