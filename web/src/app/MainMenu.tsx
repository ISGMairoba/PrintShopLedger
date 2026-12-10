import { useEffect, useId, useState, type ReactNode } from 'react';
import Icon from '../Icon';
import { pageIcons } from './pageInfo';
import type { Page } from './shared';

export type MenuSection = { group: string; pages: Page[] };

/** The groups this person folded away on this device (a list of group names). */
function readFolded(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The main menu: sections from page-access.mjs (menuSections). A section with a heading folds open
 * and shut from its heading; the choice is kept for this person on this device. The section with
 * the page in use always stays open. A folded section shows a dot when a page in it needs attention
 * (a count from `attention`, also shown beside the page itself).
 */
export default function MainMenu({
  sections,
  page,
  active,
  label,
  attention,
  storageKey,
  onOpen,
  children,
}: {
  sections: MenuSection[];
  /** The page on screen. */
  page: Page;
  /** Whether a menu entry is the one in use (Materials is in use on its Count and Waste tabs). */
  active: (item: Page) => boolean;
  label: (item: Page) => string;
  attention: Partial<Record<Page, number>>;
  /** Where the folded groups are kept (per business and person). */
  storageKey: string;
  onOpen: (item: Page) => void;
  /** Entries after the pages (Help). */
  children?: ReactNode;
}) {
  const [folded, setFolded] = useState<string[]>(() => readFolded(storageKey));
  useEffect(() => setFolded(readFolded(storageKey)), [storageKey]);
  const toggle = (group: string) => {
    const next = folded.includes(group) ? folded.filter((g) => g !== group) : [...folded, group];
    setFolded(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Private browsing or full storage: the menu still folds until the page reloads.
    }
  };
  const id = useId();
  return (
    <nav aria-label="Main">
      {sections.map((section, index) => {
        const holdsPage = section.pages.some(active);
        const open = !section.group || holdsPage || !folded.includes(section.group);
        const waiting = section.pages.some((item) => (attention[item] ?? 0) > 0);
        const listId = `${id}-${index}`;
        return (
          <div
            key={section.group || section.pages.join()}
            className={`nav-section${section.group === 'Settings' ? ' nav-section-settings' : ''}`}
          >
            {section.group && (
              <button
                type="button"
                className="nav-group nav-group-toggle"
                aria-expanded={open}
                aria-controls={listId}
                disabled={holdsPage}
                title={holdsPage ? 'The page you are on is in this group' : undefined}
                onClick={() => toggle(section.group)}
              >
                <span>{section.group}</span>
                {!open && waiting && <span className="nav-dot" aria-label="Needs attention" />}
                <span className="nav-group-arrow" aria-hidden="true">
                  {open ? '▾' : '▸'}
                </span>
              </button>
            )}
            <div id={listId} hidden={!open}>
              {section.pages.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`nav-page${active(item) ? ' active' : ''}`}
                  aria-current={item === page ? 'page' : undefined}
                  onClick={() => onOpen(item)}
                >
                  <Icon name={pageIcons[item]} />
                  {label(item)}
                  {(attention[item] ?? 0) > 0 && (
                    <span className="nav-count" aria-hidden="true">
                      {attention[item]}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      {children}
    </nav>
  );
}

/**
 * Phones: up to three of this person's most used pages along the bottom, then Menu. Dashboard for
 * those who can see it, then Counter, Jobs, Customers and Products, in that order of preference.
 */
export function phoneBarPages(allowed: (item: Page) => boolean): Page[] {
  return (['Dashboard', 'Point of Service', 'Jobs', 'Customers', 'Edit Products'] as Page[])
    .filter(allowed)
    .slice(0, 3);
}
