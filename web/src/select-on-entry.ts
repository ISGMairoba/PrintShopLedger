// Editable dropdowns (combobox inputs): entering the box by a click, tap or Tab highlights what it
// shows, so typing replaces it (e.g. "Walk-in customer"). A second click places the cursor as usual.
import type { FocusEvent, MouseEvent } from 'react';

let entered: HTMLInputElement | null = null;

/** Call from the input's onFocus: highlights its text. */
export function selectOnFocus(e: FocusEvent<HTMLInputElement>) {
  const input = e.currentTarget;
  entered = input;
  input.select();
  // Some phone browsers drop a select() made while focusing: do it again once focus has settled.
  setTimeout(() => {
    if (document.activeElement === input && entered === input) input.setSelectionRange(0, input.value.length);
  }, 0);
}

/** Call from the input's onMouseUp: the click that entered the box keeps the text highlighted. */
export function keepSelectionOnEntry(e: MouseEvent<HTMLInputElement>) {
  if (entered !== e.currentTarget) return;
  entered = null;
  e.preventDefault();
}

/** Typing or leaving ends the entry. */
export function endEntry() {
  entered = null;
}
