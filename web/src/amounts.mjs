// Hide amounts (screen-money.ts has the React part): the state, and amounts for the screen.
import { currency as plainCurrency } from './receipts.mjs';

const KEY = 'printshopledger:hide-amounts';
const START_KEY = 'printshopledger:hide-amounts-at-start';
export const MASK = '₦ ••••';

const read = (key) => {
  try {
    return globalThis.localStorage?.getItem(key) === '1';
  } catch {
    return false;
  }
};
const write = (key, on) => {
  try {
    if (on) globalThis.localStorage?.setItem(key, '1');
    else globalThis.localStorage?.removeItem(key);
  } catch {}
};

let hidden = read(KEY) || read(START_KEY);
/** @type {Set<() => void>} */
export const listeners = new Set();
const apply = () => {
  if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-hide-amounts', hidden);
};
apply();

export const amountsHidden = () => hidden;
export function setAmountsHidden(on) {
  hidden = on;
  write(KEY, on);
  apply();
  for (const listener of listeners) listener();
}
/** This device starts with amounts hidden each time the app opens. */
export const hiddenAtStart = () => read(START_KEY);
export const setHiddenAtStart = (on) => write(START_KEY, on);

/** An amount on screen: ₦1,500.00, or ₦ •••• while amounts are hidden. */
export const currency = (kobo) => (hidden ? MASK : plainCurrency(kobo));
/** An amount in a message, document or file: never hidden. */
export const documentCurrency = plainCurrency;
/** Words with amounts in them (pack and range labels made for documents too), for the screen. */
export const maskAmounts = (text) =>
  hidden ? String(text ?? '').replace(/-?₦\s?[\d,]+(\.\d+)?/g, MASK) : String(text ?? '');
