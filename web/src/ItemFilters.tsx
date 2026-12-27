import { useEffect, useId, useMemo, useState } from 'react';
import Icon from './Icon';
import type { Service } from './types';
import {
  itemFilterChoices,
  itemTypeLabels,
  rememberFilters,
  rememberedFilters,
  toggleTag,
  usableFilters,
} from './item-filters.mjs';

export type ItemFilterState = { category: string; tags: string[]; type: string };
const noFilters: ItemFilterState = { category: '', tags: [], type: '' };

/**
 * The filters of a products or services page, remembered on this device for each user, business and
 * branch (scope). Once the items are loaded, a renamed or deleted tag or category is dropped.
 */
export function useItemFilters(page: string, scope: string, services: Service[], ready: boolean) {
  const [state, setState] = useState(() => ({
    scope,
    filters: rememberedFilters(page, scope) as ItemFilterState,
  }));
  const [tagsOpen, setTagsOpen] = useState(false);
  const tagsId = useId();
  // Another branch or user: their own choice, never the last one's.
  const current = state.scope === scope ? state.filters : (rememberedFilters(page, scope) as ItemFilterState);
  const value = useMemo(
    () => (ready && services.length ? (usableFilters(services, current) as ItemFilterState) : current),
    [ready, services, current],
  );
  useEffect(() => {
    if (state.scope !== scope || state.filters !== value) setState({ scope, filters: value });
    rememberFilters(page, value, scope);
  }, [page, scope, value, state]);
  const { categories, tags } = useMemo(() => itemFilterChoices(services), [services]);
  return {
    value,
    set: (filters: ItemFilterState) => setState({ scope, filters }),
    categories,
    tags,
    tagsOpen,
    setTagsOpen,
    tagsId,
  };
}
type Filters = ReturnType<typeof useItemFilters>;

export function ItemFilterFields({ filters, types = true }: { filters: Filters; types?: boolean }) {
  const { value, set, categories } = filters;
  return (
    <>
      {(categories.length > 0 || value.category) && (
        <select
          aria-label="Category"
          value={value.category}
          onChange={(e) => set({ ...value, category: e.target.value })}
        >
          <option value="">Any category</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
          <option value="-">No category</option>
        </select>
      )}
      {types && (
        <select
          aria-label="Type"
          value={value.type}
          onChange={(e) => set({ ...value, type: e.target.value })}
        >
          <option value="">Any type</option>
          {Object.entries(itemTypeLabels).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

export default function ItemFilters({ filters, types = true }: { filters: Filters; types?: boolean }) {
  return (
    <>
      <ItemFilterFields filters={filters} types={types} />
      <ItemTagButtons filters={filters} />
    </>
  );
}

export function ItemTagButtons({ filters }: { filters: Filters }) {
  const { value, set, tags, tagsOpen, setTagsOpen, tagsId } = filters;
  const count = value.tags.length;
  return (
    <>
      {(tags.length > 0 || count > 0) && (
        <button
          type="button"
          className="secondary filter-icon-button"
          aria-label={count ? `Tags, ${count} selected` : 'Tags'}
          title="Tags"
          aria-expanded={tagsOpen}
          aria-controls={tagsOpen ? tagsId : undefined}
          onClick={() => setTagsOpen(!tagsOpen)}
        >
          <Icon name="tags" />
          {count > 0 && <span className="filter-count">{count}</span>}
        </button>
      )}
      {(value.category || count > 0 || value.type) && (
        <button
          type="button"
          className="secondary filter-icon-button"
          aria-label="Reset filters"
          title="Reset filters"
          onClick={() => set(noFilters)}
        >
          <Icon name="sync" />
        </button>
      )}
    </>
  );
}

/** The tags, in one row of their own under the toolbar; opened with the Tags button. */
export function ItemTagRow({ filters }: { filters: Filters }) {
  const { value, set, tags, tagsOpen, tagsId } = filters;
  if (!tagsOpen || !tags.length) return null;
  return (
    <div className="tag-row" id={tagsId} role="group" aria-label="Filter by tag">
      {tags.map((tag) => {
        const on = value.tags.some((t) => t.toLowerCase() === tag.toLowerCase());
        return (
          <button
            type="button"
            key={tag}
            className={`tag-option${on ? ' active' : ''}`}
            aria-pressed={on}
            onClick={() => set({ ...value, tags: toggleTag(value.tags, tag) })}
          >
            {tag}
          </button>
        );
      })}
    </div>
  );
}
