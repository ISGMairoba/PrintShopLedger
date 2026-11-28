// Job list settings (Business Settings → Jobs & payments), apart from job-sheet.mjs so settings
// checks load nothing else.
/** Who may print and enter sheets, what they show, and how they start (Business Settings). */
export const defaultJobSheets = () => ({
  /** The lowest rank that may print job lists (Admin). */
  printRank: 2,
  /** The lowest rank that may enter what was written on a sheet (Admin). */
  enterRank: 2,
  /** Prices and balances on the sheet: off, workers do not need the money. */
  prices: false,
  /** The customer's phone on the sheet. */
  phone: false,
  sort: 'timeLeft',
});
export const SHEET_SORTS = /** @type {const} */ ([
  ['timeLeft', 'Time left (late first)'],
  ['added', 'Time added'],
  ['stage', 'Current stage'],
  ['customer', 'Customer'],
  ['quantity', 'Quantity (most first)'],
  ['number', 'Job number'],
]);
export const SHEET_DUE = /** @type {const} */ ([
  ['any', 'Any time'],
  ['late', 'Late'],
  ['today', 'Due by today'],
  ['3', 'Due within 3 days'],
  ['7', 'Due within 7 days'],
]);
export function validJobSheetSettings(value) {
  const v = { ...defaultJobSheets(), ...(value && typeof value === 'object' ? value : {}) };
  if (
    ![2, 3, 4, 5].includes(v.printRank) ||
    ![2, 3, 4, 5].includes(v.enterRank) ||
    typeof v.prices !== 'boolean' ||
    typeof v.phone !== 'boolean' ||
    !SHEET_SORTS.some(([k]) => k === v.sort)
  )
    throw Error('Check the job list settings.');
  return {
    printRank: v.printRank,
    enterRank: v.enterRank,
    prices: v.prices,
    phone: v.phone,
    sort: v.sort,
  };
}

