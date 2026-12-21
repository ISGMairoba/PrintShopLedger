import { useSuggestionList } from './useSuggestionList';
import { endEntry, keepSelectionOnEntry, selectOnFocus } from './select-on-entry';
import { useId, useState } from 'react';
import { recentCorrectionJobs, jobChoiceLabel } from './job-search.mjs';
import type { Ledger, Job } from './types';
import { useWords } from './Words';
export default function JobCorrectionPicker({
  ledger,
  days,
  value,
  onChange,
}: {
  ledger: Ledger;
  days: number;
  value: string;
  onChange: (id: string) => void;
}) {
  const { w } = useWords();
  const id = useId(),
    [text, setText] = useState(''),
    [open, setOpen] = useState(false),
    [active, setActive] = useState(0),
    [all, setAll] = useState(false);
  const suggestions = useSuggestionList(open, active, text);
  const selected = ledger.jobs.find((job) => job.id === value),
    choices: Job[] = recentCorrectionJobs(ledger, all ? '' : text, days),
    visible = choices.slice(0, 100);
  function choose(index: number) {
    const job = visible[index];
    if (!job) return;
    onChange(job.id);
    setText(jobChoiceLabel(job));
    setOpen(false);
    setActive(0);
  }
  return (
    <div className="listed-combobox">
      <label htmlFor={id}>{w('Job to adjust')}</label>
      <div className="listed-combobox-input">
        <input
          id={id}
          role="combobox"
          aria-label={w('Job to adjust')}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && visible[active] ? `${id}-option-${active}` : undefined}
          placeholder={w('Type job ID, description or service')}
          value={text}
          autoComplete="off"
          onChange={(e) => {
            endEntry();
            setText(e.target.value);
            onChange('');
            setAll(false);
            setOpen(true);
            setActive(0);
          }}
          onFocus={(e) => {
            selectOnFocus(e);
            setAll(!!selected);
            setOpen(true);
          }}
          onMouseUp={keepSelectionOnEntry}
          onBlur={() => {
            endEntry();
            setTimeout(() => setOpen(false), 200);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((n) => Math.min(n + 1, visible.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((n) => Math.max(0, n - 1));
            } else if (e.key === 'Enter' && open && visible[active]) {
              e.preventDefault();
              choose(active);
            } else if (e.key === 'Escape' && open) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
        <button
          type="button"
          className="secondary"
          aria-label={w('Show recent jobs')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setAll(true);
            setOpen(true);
            setActive(0);
          }}
        >
          ▾
        </button>
      </div>
      {open && (
        <div
          id={`${id}-list`}
          ref={suggestions}
          role="listbox"
          aria-label={w('Recent jobs')}
          className="listed-combobox-list"
        >
          {visible.map((job, index) => (
            <button
              type="button"
              key={job.id}
              id={`${id}-option-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(index)}
            >
              {jobChoiceLabel(job)}
              <small>{new Date(job.createdAt).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' })}</small>
            </button>
          ))}
          {!visible.length && (
            <p>
              {w('No matching job in the last')} {days} days. A Manager can change the window in Business
              Settings.
            </p>
          )}
          {choices.length > 100 && (
            <p>Type more of the ID or description to narrow {choices.length} matches.</p>
          )}
        </div>
      )}
      <small>
        Last {days} days · Newest first · ID matches first. {w('Select a listed job to continue.')}
      </small>
    </div>
  );
}
