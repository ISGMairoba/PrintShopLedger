import { customerInfo } from './customer-privacy.mjs';
import { useSuggestionList } from './useSuggestionList';
import { endEntry, keepSelectionOnEntry, selectOnFocus } from './select-on-entry';
import { useId, useState, useLayoutEffect, useRef } from 'react';
export default function ListedCombobox({
  label,
  name,
  maxLength,
  options,
  value: controlled,
  defaultValue = '',
  onChange: report,
  disabled,
  commitTag,
  details,
  placeholder,
  required = true,
  emptyText = 'No matching suggestion.',
}: {
  label: string;
  name?: string;
  maxLength?: number;
  options: string[];
  value?: string;
  defaultValue?: string;
  disabled?: boolean;
  commitTag?: (text: string) => void;
  details?: Record<string, string>;
  onChange?: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  emptyText?: string;
}) {
  const [own, setOwn] = useState(defaultValue);
  const value = controlled ?? own;
  function onChange(text: string) {
    if (controlled === undefined) setOwn(text);
    report?.(text);
  }
  const id = useId(),
    [open, setOpen] = useState(false),
    [showAll, setShowAll] = useState(false),
    [active, setActive] = useState(0);
  const suggestions = useSuggestionList(open, active, value);
  const input = useRef<HTMLInputElement>(null);
  const [suffix, setSuffix] = useState('');
  useLayoutEffect(() => {
    if (open && suffix) input.current?.setSelectionRange(value.length, value.length + suffix.length);
  }, [suffix, value, open]);
  const matches = options.filter((item) => item.toLowerCase().includes(value.toLowerCase()));
  const choices = showAll ? options : matches;
  function choose(item: string) {
    setSuffix('');
    if (commitTag) commitTag(item);
    else onChange(item);
    setOpen(false);
    setActive(0);
  }
  const personal = name === 'customer' || name === 'statement-customer';
  return (
    <div className="listed-combobox">
      <label htmlFor={id}>{label}</label>
      <div className="listed-combobox-input">
        <input
          ref={input}
          disabled={disabled}
          maxLength={maxLength}
          id={id}
          aria-label={label}
          data-customer-private={personal || undefined}
          name={name}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="both"
          aria-activedescendant={open && choices[active] ? `${id}-option-${active}` : undefined}
          value={open ? value + suffix : value}
          autoComplete="off"
          placeholder={placeholder}
          required={required}
          onChange={(e) => {
            endEntry();
            const typed = e.target.value;
            const event = e.nativeEvent as InputEvent;
            const match =
              typed.trim() &&
              !event.isComposing &&
              !event.inputType?.startsWith('delete') &&
              e.target.selectionStart === typed.length
                ? options.find((item) => item.toLowerCase().startsWith(typed.toLowerCase()))
                : undefined;
            setSuffix(match?.slice(typed.length) ?? '');
            onChange(typed);
            setShowAll(false);
            setOpen(options.length > 0 || !!commitTag);
            setActive(
              match
                ? options.filter((item) => item.toLowerCase().includes(typed.toLowerCase())).indexOf(match)
                : 0,
            );
          }}
          onFocus={(e) => {
            setSuffix('');
            selectOnFocus(e);
            setShowAll(options.includes(value));
            setOpen(options.length > 0);
          }}
          onClick={() => {
            if (!open && options.length) setOpen(true);
          }}
          onMouseUp={keepSelectionOnEntry}
          onBlur={() => {
            endEntry();
            const match = options.find((item) => item.toLowerCase() === (value + suffix).toLowerCase());
            if (open && commitTag) commitTag(match ?? value);
            else if (open && match && match !== value) onChange(match);
            setOpen(false);
            setSuffix('');
          }}
          onKeyDown={(e) => {
            if (commitTag && (e.key === 'Enter' || e.key === ',') && !e.nativeEvent.isComposing) {
              e.preventDefault();
              choose(open && suffix ? (choices[active] ?? value) : value);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((index) => Math.min(index + 1, choices.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((index) => Math.max(0, index - 1));
            } else if (e.key === 'Enter' && open && choices[active]) {
              e.preventDefault();
              choose(choices[active]);
            } else if (e.key === 'Escape' && open) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
        {options.length > 0 && (
          <button
            type="button"
            disabled={disabled}
            className="secondary"
            tabIndex={-1}
            aria-label={`Show ${label.toLowerCase()} options`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (open && showAll) {
                setOpen(false);
                return;
              }
              input.current?.focus();
              setSuffix('');
              setShowAll(true);
              setOpen(true);
              setActive(0);
            }}
          >
            ▾
          </button>
        )}
      </div>
      {open && (
        <div
          className="listed-combobox-list"
          id={`${id}-list`}
          ref={suggestions}
          role="listbox"
          aria-label={`${label} options`}
        >
          {choices.map((item, index) => (
            <button
              type="button"
              id={`${id}-option-${index}`}
              key={item}
              role="option"
              tabIndex={-1}
              aria-selected={index === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(item)}
            >
              {personal ? customerInfo(item) : item}
              {details?.[item] && <small> · {details[item]}</small>}
            </button>
          ))}
          {!choices.length && <p>{emptyText}</p>}
        </div>
      )}
    </div>
  );
}
