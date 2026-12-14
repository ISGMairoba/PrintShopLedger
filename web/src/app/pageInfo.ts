import type { IconName } from '../Icon';
import type { Page } from './shared';

/** The icon shown next to each page in the main navigation. */
export const pageIcons: Record<Page, IconName> = {
  Dashboard: 'dashboard',
  Reports: 'reports',
  'Point of Service': 'drawer',
  Quotations: 'quote',
  'Pricing Templates': 'services',
  'Price & compare': 'calculator',
  'My Sales': 'sales',
  Jobs: 'jobs',
  Customers: 'customers',
  'Payment Reminders': 'reminder',
  Payments: 'payments',
  Payees: 'customers',
  Accounts: 'payments',
  Expenses: 'expenses',
  Materials: 'materials',
  'Material Waste': 'waste',
  'Stock Count': 'history',
  Partners: 'customers',
  Services: 'services',
  'Edit Products': 'edit',
  'Stock History': 'history',
  'Print Settings': 'quantity',
  Users: 'users',
  'My Account': 'account',
  'Business Settings': 'settings',
  'Conflict Inbox': 'inbox',
  'Sale Adjustments': 'adjustments',
};

const workAndPayments = 'Track work and keep every payment attached to its job.';

/** The one-line description under each page title. */
export const pageDescriptions: Record<Page, string> = {
  Dashboard: 'Sales, collections, expenses and current business position.',
  Reports: 'Customer statements, transaction records and summaries, with spreadsheet and PDF export.',
  'Sale Adjustments': 'Approve and review changes to sales and customer credit.',
  'Material Waste': 'Track extra material use, damage and reprints.',
  'Stock Count': 'Count materials all at once or shelf by shelf; an Admin reviews and finishes the count.',
  Partners: 'Stock kept for regular clients: agreements, stock on hand, preparing stock in batches.',
  'Business Settings': '',
  'Pricing Templates': 'Manage pricing templates and their costs.',
  'Price & compare': 'Price jobs from templates and compare options for clients.',
  'Edit Products':
    'Your products with their stock: add stock, set the counted quantity, split, or edit name and price.',
  'Conflict Inbox': 'Review pending work from connected staff devices.',
  'My Account': 'Manage your username and password.',
  Payees: 'Manage suppliers and review their expenses, payments and outstanding balances.',
  Accounts: 'Expected account balances, transfers and reconciliation.',
  Expenses: 'Record expenses, payments and material purchases.',
  'My Sales': 'Review your transactions and record a verified drawer handover.',
  Users: 'Manage staff accounts, ranks and business access.',
  'Print Settings': 'Set default printer, paper, font and margins for this device.',
  Customers: 'Manage customer details and credit limits.',
  Materials: 'Manage materials, quantities and pricing requirements.',
  'Stock History': 'Review every material change and stock adjustment.',
  Services: 'Define services, their base materials and prices.',
  'Point of Service': 'Take new jobs, receive payments and hand over finished work.',
  Quotations: 'Price work for customers, send quotations and turn accepted ones into jobs.',
  'Payment Reminders': 'See who owes money, oldest first, and send a friendly reminder with their statement.',
  Jobs: workAndPayments,
  Payments: workAndPayments,
};
