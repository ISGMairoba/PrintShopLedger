// The branch this device works in. It is remembered per business sign-in, and every request to
// the server says it (header x-psl-branch), so the server tags new records with the branch.
import { MAIN, setLocalBranch } from './branches.mjs';

const key = (scope: string) => `printshopledger:branch:v1:${scope}`;
let current = MAIN;

/** The branch requests are sent for now. */
export const requestBranch = () => current;
/**
 * chosen: the branch sells only the items chosen for it (items added here are sold here).
 * owns: items added here belong to the branch (everyone below General Manager).
 * many: the business has branches, so sales record who owned the item.
 */
export function setRequestBranch(id: string | null | undefined, chosen = false, owns = true, many = false) {
  current = id || MAIN;
  setLocalBranch(current, chosen, owns, many);
}
export function storedBranch(scope: string): string | null {
  try {
    return localStorage.getItem(key(scope));
  } catch {
    return null;
  }
}
export function storeBranch(scope: string, id: string) {
  try {
    localStorage.setItem(key(scope), id);
  } catch {}
}
/** fetch for the app's server client: adds the branch header when it is not the main branch. */
export const branchFetch: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (!headers.has('x-psl-branch') && current !== MAIN) headers.set('x-psl-branch', current);
  // This version reads a copy without costs (hidden-costs.mjs); an older one is asked to update.
  const url = input instanceof Request ? input.url : String(input);
  if (url.includes('/rest/v1/rpc/')) headers.set('x-psl-costs', '1');
  return fetch(input, { ...init, headers });
};
