import { createContext, useContext } from 'react';
import { ALL_RIGHTS, type MoneyRights } from './money-rights.mjs';

/** What the signed-in person may do with costs, prices and profit here (money-rights.mjs). */
export const MoneyRightsContext = createContext<MoneyRights>(ALL_RIGHTS);
export const useMoneyRights = () => useContext(MoneyRightsContext);

/** Shown with figures someone can see but not change. */
export const seeOnly = {
  costs: 'You can see costs but not change them.',
  prices: 'You can’t change selling prices. Ask someone who can.',
};
