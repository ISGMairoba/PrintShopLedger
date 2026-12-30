import { createContext, useContext, type ReactNode } from 'react';
import { ALL_RIGHTS, type MoneyRights } from './money-rights.mjs';
import { TemplateAuditContext } from './TemplateFields';

/** What the signed-in person may do with costs, prices and profit here (money-rights.mjs). */
export const MoneyRightsContext = createContext<MoneyRights>(ALL_RIGHTS);
export const useMoneyRights = () => useContext(MoneyRightsContext);

/** Shown with figures someone can see but not change. */
export const seeOnly = {
  costs: 'You can see costs but not change them.',
  prices: 'You can’t change selling prices. Ask someone who can.',
};

export function MoneyRightsProvider({ rights, children }: { rights: MoneyRights; children: ReactNode }) {
  return (
    <MoneyRightsContext.Provider value={rights}>
      {/* The whole template calculation shows both what a job costs and what it earns. */}
      <TemplateAuditContext.Provider value={rights.seeCosts && rights.seeProfit}>
        {children}
      </TemplateAuditContext.Provider>
    </MoneyRightsContext.Provider>
  );
}
