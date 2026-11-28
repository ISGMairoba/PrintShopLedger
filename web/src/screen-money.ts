// Hide amounts (owner, 28 Nov): every amount on screen shows as ₦ •••• while clients can see the
// screen. Only the screen: receipts, quotations, job lists and messages use receipts.mjs currency
// (or documentCurrency here) and are never hidden. Remembered on this device until turned off; a
// device can be set to start hidden each time the app opens (Business Settings → Security).
import { useSyncExternalStore } from 'react';
import { amountsHidden, listeners } from './amounts.mjs';

export * from './amounts.mjs';

/** Re-renders when amounts are hidden or shown. */
export function useAmountsHidden() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    amountsHidden,
    () => false,
  );
}

