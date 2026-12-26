// Products and services pages: filter by category, tags and type (owner, 26 Dec 2026).
// The choice is remembered on this device, per page.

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

const key = (page) => `psl:item-filters:${page}`;
export function rememberedFilters(page) {
  try {
    const saved = JSON.parse(localStorage.getItem(key(page)) ?? 'null');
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
export function rememberFilters(page, filters) {
  try {
    localStorage.setItem(key(page), JSON.stringify(filters));
  } catch {
    // Not kept on this device; the filters still work.
  }
}
