import Icon from './Icon';
import { createContext, useContext, useLayoutEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
type Props = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
  className?: string;
  closeLabel?: string;
  /** Actions may target a form inside the body with the native `form` attribute. */
  footer?: ReactNode;
};
let openModals = 0;
let previousOverflow = '';

// The lock screen: while the app is locked, its open windows step out of the way (closed, but kept
// with everything typed in them) and come back in the same order when the same person unlocks.
// Windows of the lock screen itself are outside AppLayer and are not affected.
export const AppLayer = createContext(false);
let appLocked = false;
const shown: HTMLDialogElement[] = [];
export function setAppLocked(locked: boolean) {
  if (locked === appLocked) return;
  appLocked = locked;
  for (const element of shown) {
    if (locked && element.open) element.close();
    else if (!locked && !element.open && element.isConnected) element.showModal();
  }
}
export default function Modal({
  title,
  children,
  onClose,
  busy = false,
  wide = false,
  className = '',
  closeLabel = 'Close',
  footer,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const inApp = useContext(AppLayer);
  useLayoutEffect(() => {
    const element = dialog.current!;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (openModals++ === 0) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    if (inApp) shown.push(element);
    if (!(inApp && appLocked)) element.showModal();
    window.dispatchEvent(new Event('feedback:modal'));
    const input = element.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])',
    );
    // Touch users choose when to open the keyboard; focus the dialog initially.
    if (window.matchMedia('(pointer: fine)').matches) input?.focus();
    else element.focus({ preventScroll: true });
    return () => {
      if (inApp) shown.splice(shown.indexOf(element), 1);
      element.close();
      window.dispatchEvent(new Event('feedback:modal'));
      if (--openModals === 0) document.body.style.overflow = previousOverflow;
      queueMicrotask(() => {
        if (opener?.isConnected && !document.querySelector('dialog[open]')) opener.focus();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className={`modal ${wide ? 'modal-wide' : ''} ${className}`}
      aria-labelledby={titleId}
      aria-modal="true"
      aria-busy={busy}
      tabIndex={-1}
      autoFocus
      onKeyDown={(event) => {
        const target = event.target;
        if (
          event.key === 'Enter' &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          target instanceof HTMLInputElement &&
          target.form &&
          !['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'file', 'range', 'color'].includes(
            target.type,
          )
        ) {
          event.preventDefault();
        }
        if (event.key !== 'Tab') return;
        const element = dialog.current!;
        const controls = Array.from(
          element.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((control) => control.getClientRects().length > 0);
        if (!controls.length) {
          event.preventDefault();
          element.focus();
          return;
        }
        const first = controls[0],
          last = controls[controls.length - 1];
        if (
          event.shiftKey &&
          (document.activeElement === first || !element.contains(document.activeElement))
        ) {
          event.preventDefault();
          last.focus();
        } else if (
          !event.shiftKey &&
          (document.activeElement === last || !element.contains(document.activeElement))
        ) {
          event.preventDefault();
          first.focus();
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="modal-header">
        <h2 id={titleId}>{title}</h2>
        <button
          type="button"
          className="secondary modal-close"
          aria-label={closeLabel}
          title={closeLabel}
          disabled={busy}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="modal-body">{children}</div>
      {footer && <div className="modal-footer">{footer}</div>}
    </dialog>,
    document.body,
  );
}
