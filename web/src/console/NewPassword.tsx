import { useId, useRef, useState } from 'react';
import Icon from '../Icon';

// No look-alike characters (0/O, 1/l/I), so a password read out or written down survives.
const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A readable random password: three groups of four, e.g. "k7Qm-3xTp-Wn9r". */
export function makePassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = [...bytes].map((b) => LETTERS[b % LETTERS.length]);
  return [0, 4, 8].map((i) => chars.slice(i, i + 4).join('')).join('-');
}

/**
 * A new password with Show and Generate (console audit C-12). Its form reads it as `password`. A
 * generated one is shown, so it can be given to the person.
 */
export default function NewPassword({ label }: { label: string }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState(false);
  return (
    <div className="console-password">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name="password"
        type={shown ? 'text' : 'password'}
        minLength={12}
        autoComplete="new-password"
        required
        ref={input}
      />
      <div className="material-actions">
        <button type="button" className="secondary" onClick={() => setShown((s) => !s)}>
          <Icon name={shown ? 'close' : 'search'} /> {shown ? 'Hide' : 'Show'}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            if (input.current) input.current.value = makePassword();
            setShown(true);
          }}
        >
          <Icon name="sync" /> Generate
        </button>
      </div>
    </div>
  );
}
