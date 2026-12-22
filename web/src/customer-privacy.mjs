// Display values only. The ledger, searches and outgoing documents retain the originals.
const key = 'printshopledger:hide-customer-info';
let hidden = false;
try {
  hidden = globalThis.localStorage?.getItem(key) === '1';
} catch {}
function apply() {
  if (typeof document !== 'undefined')
    document.documentElement.toggleAttribute('data-hide-customers', hidden);
}
apply();
export const customersHidden = () => hidden;
export function setCustomersHidden(value) {
  hidden = !!value;
  try {
    if (hidden) globalThis.localStorage?.setItem(key, '1');
    else globalThis.localStorage?.removeItem(key);
  } catch {}
  apply();
}
export const customerInfo = (text) => (hidden && text ? '••••' : text);
