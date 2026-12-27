import { useEffect, useState } from 'react';
import Modal from './Modal';
import { itemHistoryLines } from './item-history.mjs';
import { currency } from './screen-money';
import type { Service } from './types';

/** Services → History: an item's recorded changes, with who owned it and where it was sold. */
export default function ItemHistoryDialog({
  service,
  names,
  load,
  onClose,
}: {
  service: Service;
  names: Record<string, string>;
  load: (serviceId: string) => Promise<unknown[]>;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<unknown[] | null>(null);
  const [error, setError] = useState('');
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when the window opens.
  useEffect(() => {
    let open = true;
    load(service.id)
      .then((r) => open && setRows(r))
      .catch((cause) => open && setError(cause instanceof Error ? cause.message : String(cause)));
    return () => {
      open = false;
    };
  }, [service.id]);
  return (
    <Modal title={`History: ${service.description}`} onClose={onClose}>
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : !rows ? (
        <p role="status">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="muted">No recorded changes.</p>
      ) : (
        <ul className="item-history">
          {itemHistoryLines(rows, names, currency).map((line) => (
            <li key={line.at + line.text}>
              {line.text}
              <small>
                {line.by} · {new Date(line.at).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' })}
              </small>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">Changes of owner made before this was added are not listed.</p>
    </Modal>
  );
}
