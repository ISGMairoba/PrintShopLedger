import { MASK, amountsHidden } from '../amounts.mjs';
/** Types and small formatting helpers shared by the app shell and its pages. */
export type Shop = {
  id: string;
  name: string;
  userId: string;
  role: string;
  rank: number;
  accessLevel: number;
  username: string;
  staffName: string;
  /** Their own initials for the round avatar (up to 2), if set. */
  initials?: string;
};
export type Page =
  | 'Dashboard'
  | 'Reports'
  | 'Sale Adjustments'
  | 'Material Waste'
  | 'Stock Count'
  | 'Partners'
  | 'My Sales'
  | 'Point of Service'
  | 'Quotations'
  | 'Payment Reminders'
  | 'Jobs'
  | 'Customers'
  | 'Payments'
  | 'Materials'
  | 'Stock History'
  | 'Services'
  | 'Print Settings'
  | 'Users'
  | 'Payees'
  | 'Accounts'
  | 'Expenses'
  | 'My Account'
  | 'Business Settings'
  | 'Pricing Templates'
  | 'Price & compare'
  | 'Edit Products'
  | 'Conflict Inbox';
// Formatters are made once: making one for every amount or date shown is slow on long lists.
const naira = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' });
/** An amount on screen; ₦ •••• while amounts are hidden (amounts.mjs). */
export const currency = (amount: number) => (amountsHidden() ? MASK : naira.format(amount / 100));
export const shortId = (id: string) => id.slice(0, 8).toUpperCase();
const shortDate = new Intl.DateTimeFormat('en-NG', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Africa/Lagos',
});
export const dateLabel = (value: string) => shortDate.format(new Date(value));
export const errorMessage = (error: unknown) =>
  error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
    ? error.message
    : 'Something went wrong.';
