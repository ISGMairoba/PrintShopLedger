import { useEffect, useMemo, useState } from 'react';
import Icon from './Icon';
import type { Service } from './types';
import { itemFilterChoices, itemTypeLabels, rememberFilters, rememberedFilters } from './item-filters.mjs';

export type ItemFilterState = { category: string; tags: string[]; type: string };

/** The filters for a products or services page, remembered on this device. */
export function useItemFilters(page: string) {
  const [filters, setFilters] = useState<ItemFilterState>(() => rememberedFilters(page));
  useEffect(() => rememberFilters(page, filters), [page, filters]);
  return [filters, setFilters] as const;
}

/** Category, Tags and (optionally) Type, for the toolbar. Shown only when there is something to pick. */
export default function ItemFilters({
  services,
  value,
  onChange,
  types = true,
}: {
  services: Service[];
  value: ItemFilterState;
  onChange: (next: ItemFilterState) => void;
  types?: boolean;
}) {
  const { categories, tags } = useMemo(() => itemFilterChoices(services), [services]);
  const left = tags.filter((t) => !value.tags.includes(t));
  const any = value.category || value.tags.length || value.type;
  return (
    <>
      {(categories.length > 0 || value.category) && (
        <select
          aria-label="Category"
          value={value.category}
          onChange={(e) => onChange({ ...value, category: e.target.value })}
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
      {(left.length > 0 || value.tags.length > 0) && (
        <select
          aria-label="Add a tag filter"
          value=""
          onChange={(e) => e.target.value && onChange({ ...value, tags: [...value.tags, e.target.value] })}
        >
          <option value="">{value.tags.length ? 'Another tag' : 'Any tag'}</option>
          {left.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      )}
      {types && (
        <select
          aria-label="Type"
          value={value.type}
          onChange={(e) => onChange({ ...value, type: e.target.value })}
        >
          <option value="">Any type</option>
          {Object.entries(itemTypeLabels).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      )}
      {value.tags.length > 0 && (
        <ul className="tag-chips" aria-label="Tag filters">
          {value.tags.map((t) => (
            <li key={t}>
              {t}
              <button
                type="button"
                className="tag-remove"
                aria-label={`Remove tag filter ${t}`}
                onClick={() => onChange({ ...value, tags: value.tags.filter((x) => x !== t) })}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {any ? (
        <button
          type="button"
          className="text-button"
          onClick={() => onChange({ category: '', tags: [], type: '' })}
        >
          Clear filters
        </button>
      ) : null}
    </>
  );
}
