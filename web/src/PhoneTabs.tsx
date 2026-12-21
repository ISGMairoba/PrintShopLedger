import { useState } from 'react';
import type { Page } from './app/shared';
import SearchSelect from './SearchSelect';
import { phoneBarPages } from './app/MainMenu';

export function usePhoneTabs(person: string, available: Page[]) {
  const key = 'psl-shortcuts:' + person;
  const [change, refresh] = useState(0);
  const [failed, setFailed] = useState('');
  const defaults = phoneBarPages((p) => available.includes(p));
  let tabs = defaults;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Array.isArray(saved)) {
      const permitted = available
        .filter((p) => saved.includes(p))
        .sort((a, b) => saved.indexOf(a) - saved.indexOf(b));
      if (permitted.length) tabs = permitted.slice(0, 3);
    }
  } catch {
    /* Use the standard menu when storage is unavailable. */
  }
  function update(next: Page[] | null) {
    try {
      if (next) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      setFailed('');
      refresh(change + 1);
    } catch {
      setFailed(key);
    }
  }
  return { tabs, available, update, error: failed === key };
}

export function PhoneTabs({
  config,
  label,
}: {
  config: ReturnType<typeof usePhoneTabs>;
  label: (p: Page) => string;
}) {
  const { tabs, available, update, error } = config;
  const [adding, setAdding] = useState(0);
  function move(i: number, delta: number) {
    const next = [...tabs];
    [next[i], next[i + delta]] = [next[i + delta], next[i]];
    update(next);
  }
  return (
    <section className="phone-preferences">
      <h3>Mobile navigation</h3>
      <p className="muted">
        Choose up to three shortcuts on this device. Menu stays last. Changes save automatically.
      </p>
      {tabs.map((page, i) => (
        <div className="shortcut-row" key={page}>
          <strong>{label(page)}</strong>
          <button
            type="button"
            className="secondary"
            disabled={!i}
            aria-label={'Move ' + label(page) + ' up'}
            onClick={() => move(i, -1)}
          >
            ↑
          </button>
          <button
            type="button"
            className="secondary"
            disabled={i === tabs.length - 1}
            aria-label={'Move ' + label(page) + ' down'}
            onClick={() => move(i, 1)}
          >
            ↓
          </button>
          <button
            type="button"
            className="secondary"
            disabled={tabs.length === 1}
            aria-label={'Remove ' + label(page)}
            onClick={() => update(tabs.filter((p) => p !== page))}
          >
            ×
          </button>
        </div>
      ))}
      {tabs.length < 3 && tabs.length < available.length && (
        <label>
          Add shortcut
          <SearchSelect
            key={adding}
            value=""
            label="Add shortcut"
            placeholder="Choose a page"
            options={available.filter((p) => !tabs.includes(p)).map((p) => ({ value: p, label: label(p) }))}
            onChange={(v) => {
              const next = available.find((p) => p === v);
              if (next && !tabs.includes(next)) {
                update([...tabs, next]);
                setAdding(adding + 1);
              }
            }}
          />
        </label>
      )}
      <button type="button" className="secondary" onClick={() => update(null)}>
        Restore default shortcuts
      </button>
      {error && <p role="alert">Could not save shortcuts on this device.</p>}
    </section>
  );
}
