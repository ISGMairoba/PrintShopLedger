import { useId, useState, type ReactNode } from 'react';
import DialogActions from '../DialogActions';
import Modal from '../Modal';

/**
 * Confirm a console action that is hard to undo (console audit C-8, C-9, C-21). Cancel, then the main
 * action. Optionally asks for a reason (kept in the Activity log) and for a word to be typed exactly
 * (the business or person's name) before the action can be used.
 */
export default function ConsoleConfirm({
  title,
  children,
  action,
  reason = false,
  typeToConfirm,
  onCancel,
  onConfirm,
}: {
  title: string;
  children: ReactNode;
  /** The main button's label, e.g. "Sign out". */
  action: string;
  /** Ask for a reason (required). */
  reason?: boolean;
  /** Text that must be typed exactly before the action can be used. */
  typeToConfirm?: string;
  onCancel: () => void;
  /** Resolves when done; a thrown error is shown in the dialog, which stays open. */
  onConfirm: (reason: string) => Promise<unknown>;
}) {
  const form = useId();
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState(''),
    [typed, setTyped] = useState('');
  const ready = !typeToConfirm || typed.trim() === typeToConfirm.trim();
  return (
    <Modal
      title={title}
      busy={busy}
      onClose={onCancel}
      footer={
        <DialogActions form={form} busy={busy} disabled={!ready} onCancel={onCancel}>
          {action}
        </DialogActions>
      }
    >
      <form
        id={form}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ready) return;
          const data = new FormData(e.currentTarget);
          setBusy(true);
          setProblem('');
          try {
            await onConfirm(String(data.get('reason') ?? '').trim());
          } catch (cause) {
            setProblem(cause instanceof Error ? cause.message : String(cause));
            setBusy(false);
          }
        }}
      >
        <div className="console-confirm">{children}</div>
        {reason && (
          <label>
            Reason (kept in the Activity log)
            <input
              name="reason"
              required
              minLength={3}
              maxLength={300}
              placeholder="e.g. asked by the owner"
            />
          </label>
        )}
        {typeToConfirm && (
          <label>
            Type <strong>{typeToConfirm}</strong> to confirm
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </label>
        )}
        {problem && <p role="alert">{problem}</p>}
      </form>
    </Modal>
  );
}
