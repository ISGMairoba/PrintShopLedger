import { consoleAuth } from '../cloud';

export type ConsoleMember = { userId: string; role: 'owner' | 'support'; name: string; email: string };
export type BusinessRow = {
  id: string;
  name: string;
  createdAt: string;
  ownerEmail: string | null;
  staff: number;
  customers: number;
  jobs: number;
  sales30: number;
  events7: number;
  devices7?: number;
  lastActivity: string | null;
  plan?: string | null;
  subscription?: SubscriptionState;
  expiresAt?: string | null;
  problems?: number;
  tokens30?: number;
};
export type StaffRow = {
  id: string;
  /** Sign-in id, which branch access is keyed by (console audit C-11). */
  userId?: string;
  version: number;
  name: string;
  username: string;
  role: string;
  rank: number;
  accessLevel: number;
  archived: boolean;
  createdAt: string;
  lastActivity: string | null;
};
export type BusinessDetail = {
  id: string;
  name: string;
  currency: string;
  createdAt: string;
  ownerEmail: string | null;
  settingsVersion: number | null;
  settingsChangedAt: string | null;
  staff: StaffRow[];
  records: Record<string, number>;
  storageBytes: Record<string, number>;
  daily: { day: string; events: number; sales: number }[];
};
export type ConsoleAction = {
  id: string;
  shopId: string | null;
  business: string | null;
  actorName: string;
  action: string;
  reason: string | null;
  details: Record<string, unknown>;
  at: string;
};
export type TeamMember = {
  userId: string;
  name: string;
  email: string;
  role: 'owner' | 'support';
  disabled: boolean;
  addedAt: string;
};

function client() {
  if (!consoleAuth) throw Error('The console needs the cloud connection settings.');
  return consoleAuth;
}
async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await client().rpc(name, args).abortSignal(AbortSignal.timeout(30000));
  if (error) throw Error(error.message);
  return data as T;
}
export const whoami = () => call<ConsoleMember | null>('console_whoami');
export const businesses = () => call<BusinessRow[]>('console_businesses');
export const business = (id: string) => call<BusinessDetail>('console_business', { p_shop: id });
export const activity = (shopId: string | null = null, limit = 300) =>
  call<ConsoleAction[]>('console_activity', { p_shop: shopId, p_limit: limit });
export const team = () => call<TeamMember[]>('console_team');
export const setMember = (m: { userId: string; name: string; role: string; disabled: boolean }) =>
  call<null>('console_set_member', {
    p_user: m.userId,
    p_name: m.name,
    p_role: m.role,
    p_disabled: m.disabled,
  });

/** Team accounts are created (and passwords reset) by the console-team server function. */
export async function teamAction(body: Record<string, unknown>) {
  const { data, error } = await client().functions.invoke('console-team', { body });
  if (error) {
    const context = (error as { context?: Response }).context;
    const message = context
      ? await context
          .json()
          .then((x) => x?.error)
          .catch(() => '')
      : '';
    throw Error(message || error.message);
  }
  return data as { userId?: string };
}

export async function signIn(email: string, password: string) {
  const { error } = await client().auth.signInWithPassword({ email: email.trim(), password });
  if (error)
    throw Error(error.message === 'Invalid login credentials' ? 'Wrong email or password.' : error.message);
  const me = await whoami();
  if (!me) {
    await client().auth.signOut();
    throw Error('This account is not on the console team. Use your console email, not a business account.');
  }
  return me;
}
export async function currentMember() {
  const { data } = await client().auth.getSession();
  if (!data.session) return null;
  try {
    return await whoami();
  } catch {
    return null;
  }
}
export const signOut = () => client().auth.signOut();
export async function changePassword(password: string) {
  if (password.length < 12) throw Error('Use a password of at least 12 characters.');
  const { error } = await client().auth.updateUser({ password });
  if (error) throw Error(error.message);
}

export type SavedSettings = { settings: unknown; version: number; modifiedAt: string | null };
/** A business that never saved its settings comes back with settings null and version 0. */
export const businessSettings = (id: string) =>
  call<SavedSettings | null>('console_business_settings', { p_shop: id }).then(
    (saved): SavedSettings => saved ?? { settings: null, version: 0, modifiedAt: null },
  );
export const saveBusinessSettings = (id: string, version: number, settings: unknown) =>
  call<{ version: number; modified_at: string }>('console_save_business_settings', {
    p_shop: id,
    p_version: version,
    p_settings: settings,
  });
/** Change a staff member: edit (name, username, role), grant, revoke, archive or restore. */
export const saveStaff = (shopId: string, action: string, data: Record<string, unknown>) =>
  call<null>('console_save_staff', { p_shop: shopId, p_action: action, p_data: data });
/** Add staff or set a staff password (console-staff server function). */
export async function staffAction(body: Record<string, unknown>) {
  const { data, error } = await client().functions.invoke('console-staff', { body });
  if (error) {
    const context = (error as { context?: Response }).context;
    const message = context
      ? await context
          .json()
          .then((x) => x?.error)
          .catch(() => '')
      : '';
    throw Error(message || error.message);
  }
  return data;
}

export type DeviceRow = {
  id: string;
  name: string;
  userLabel: string;
  appVersion: string;
  pending: number;
  held: number;
  lastSynced: string | null;
  history: {
    checkedAt?: string;
    checked?: number;
    differing?: number;
    windows?: { label: string; checked: number; differing: number; leftOut: number; differences: string[] }[];
  };
  firstSeen: string;
  lastSeen: string;
  signOutRequestedAt: string | null;
  signedOutAt: string | null;
  /** Failed syncs in a row (0 after a successful one) and the latest error (audit C-1). */
  syncFailures?: number;
  syncFailedAt?: string | null;
  syncError?: string | null;
  freshCopyRequestedAt?: string | null;
  freshCopyDoneAt?: string | null;
  openProblems?: number;
};
export const devices = (shopId: string) => call<DeviceRow[]>('console_devices', { p_shop: shopId });
export const deviceAction = (
  shopId: string,
  deviceId: string,
  action: 'sign-out' | 'cancel-sign-out' | 'fresh-copy' | 'cancel-fresh-copy' | 'forget',
) => call<null>('console_device_action', { p_shop: shopId, p_device: deviceId, p_action: action });

export type SubscriptionState = 'none' | 'trial' | 'active' | 'grace' | 'expired' | 'suspended';
export type ExpiryMode = 'warn' | 'read_only' | 'pages_off' | 'locked';
export type Plan = {
  id: string;
  name: string;
  price: number;
  periodDays: number;
  maxDevices: number | null;
  maxBranches?: number | null;
  monthlyTokens?: number | null;
  description: string;
  archived: boolean;
  businesses?: number;
};
export type Subscription = {
  planId: string | null;
  status: 'trial' | 'active' | 'suspended';
  startsAt: string;
  expiresAt: string | null;
  graceDays: number;
  expiryMode: ExpiryMode;
  pagesOff: string[];
  message: string;
  maxDevices: number | null;
  maxBranches?: number | null;
  updatedAt?: string;
};
export type Payment = {
  id: string;
  receiptNo?: number | null;
  planName?: string;
  amount: number;
  paidOn: string;
  method: string;
  reference: string;
  extendedTo: string | null;
  note: string;
  recordedAt: string;
  recordedBy: string | null;
  /** Voided by mistake (console audit C-20): kept in the history with the reason. */
  voidedAt?: string | null;
  voidReason?: string | null;
};
export type SubscriptionDetail = {
  subscription: Subscription | null;
  state: SubscriptionState;
  devices: number;
  payments: Payment[];
};
export const plans = () => call<Plan[]>('console_plans');
export const savePlan = (plan: Plan) => call<null>('console_save_plan', { p_plan: plan });
export const subscription = (shopId: string) =>
  call<SubscriptionDetail>('console_subscription', { p_shop: shopId });
type ExpectedTerms = {
  expectedStatus: Subscription['status'] | null;
  expectedExpiry: string | null;
  expectedPlan: string | null;
};
export const saveSubscription = (shopId: string, sub: Subscription & { reason: string } & ExpectedTerms) =>
  call<null>('console_save_subscription', { p_shop: shopId, p_sub: sub });
export const recordPayment = (
  shopId: string,
  payment: {
    amount: number;
    paidOn: string;
    method: string;
    reference: string;
    extendedTo: string | null;
    note: string;
    /** The same for every try of one payment (AUD-26): a retry returns the payment already recorded. */
    intentId?: string;
  } & ExpectedTerms,
) =>
  call<{ id: string; receiptNo: number; repeated?: boolean }>('console_record_payment', {
    p_shop: shopId,
    p_payment: payment,
  });

export const voidPayment = (shopId: string, paymentId: string, reason: string) =>
  call<{ endDateRestored: boolean; expiresAt: string | null }>('console_void_payment', {
    p_shop: shopId,
    p_payment: paymentId,
    p_reason: reason,
  });

export type TrialSettings = {
  enabled: boolean;
  planId: string | null;
  days: number;
  graceDays: number;
  expiryMode: ExpiryMode;
  pagesOff: string[];
  message: string;
  updatedAt?: string;
};
export const trialSettings = () => call<TrialSettings>('console_trial_settings');
export const saveTrialSettings = (trial: TrialSettings) =>
  call<null>('console_save_trial_settings', { p_trial: trial });
export type ServerBackup = {
  id: string;
  kind: 'reset' | 'manual' | 'restore' | 'remove';
  reason: string;
  madeBy: string;
  madeAt: string;
  rows: number;
  bytes: number;
};
/** Backups kept on the server (console audit C-19); a reset always makes one first. */
export const serverBackups = (shopId: string) =>
  call<ServerBackup[]>('console_business_backups', { p_shop: shopId });
/** Console owners only: back up, then remove the business's records (console audit C-18). */
export const resetBusiness = (shopId: string, name: string, reason: string) =>
  call<{ backup: string; rows: number }>('console_reset_business', {
    p_shop: shopId,
    p_name: name,
    p_reason: reason,
  });
/** Console owners only: back up what is there now, then put a server backup back. */
export const restoreBusiness = (shopId: string, backupId: string, name: string, reason: string) =>
  call<{ rows: number; before: string }>('console_restore_business', {
    p_shop: shopId,
    p_backup: backupId,
    p_name: name,
    p_reason: reason,
  });
export type Removal = {
  requestedAt: string;
  reason: string;
  removableAt: string;
  requestedBy: string | null;
};
/** Removal asked for this business, if any (console audit C-18). */
export const removal = (shopId: string) => call<Removal | null>('console_removal', { p_shop: shopId });
export const requestRemoval = (shopId: string, name: string, reason: string) =>
  call<{ removableAt: string }>('console_request_removal', {
    p_shop: shopId,
    p_name: name,
    p_reason: reason,
  });
export const cancelRemoval = (shopId: string, reason: string) =>
  call<null>('console_cancel_removal', { p_shop: shopId, p_reason: reason });
export const removeBusiness = (shopId: string, name: string) =>
  call<{ backup: string; rows: number }>('console_remove_business', { p_shop: shopId, p_name: name });
export type RemovedBusiness = {
  id: string;
  name: string;
  reason: string;
  madeBy: string;
  madeAt: string;
  rows: number;
  bytes: number;
};
export const removedBusinesses = () => call<RemovedBusiness[]>('console_removed_businesses');
/** Console owners only: bring a removed business back from its removal backup (audit K2). */
export const recoverBusiness = (backupId: string, name: string, reason: string) =>
  call<{ shop: string; rows: number }>('console_recover_business', {
    p_backup: backupId,
    p_name: name,
    p_reason: reason,
  });
export const businessBackup = (shopId: string) =>
  call<Record<string, unknown>>('console_business_backup', { p_shop: shopId });

export type Problem = {
  id: string;
  shopId: string;
  business: string;
  deviceId: string;
  device: string;
  kind: 'error' | 'sync';
  message: string;
  detail: { stack?: string; path?: string; appVersion?: string; browser?: string; pending?: number };
  userLabel: string;
  appVersion: string;
  count: number;
  firstAt: string;
  lastAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
};
export const problems = (shopId: string | null, open: boolean) =>
  call<Problem[]>('console_problems', { p_shop: shopId, p_open: open });
export const problemAction = (id: string, action: 'resolve' | 'reopen') =>
  call<null>('console_problem_action', { p_id: id, p_action: action });

export type ReceiptIssuer = {
  name: string;
  address: string;
  phone: string;
  email: string;
  bank: string;
  footer: string;
};
export const receiptIssuer = () => call<ReceiptIssuer>('console_receipt_issuer');
export const saveReceiptIssuer = (issuer: ReceiptIssuer) =>
  call<null>('console_save_receipt_issuer', { p_issuer: issuer });

export type Usage = {
  from: string;
  to: string;
  tokens: number;
  operations: number;
  byCategory: { category: string; tokens: number; operations: number }[];
  byKind: { kind: string; category: string; each: number; operations: number; tokens: number }[];
  daily: { day: string; tokens: number; operations: number }[];
  byBranch?: { branch: string; name: string; tokens: number; operations: number }[];
  monthlyTokens: number | null;
};
export type UsageWeight = { pattern: string; category: string; tokens: number };
export const usage = (shopId: string, from: string, to: string) =>
  call<Usage>('console_usage', { p_shop: shopId, p_from: from, p_to: to });
export const usageWeights = () => call<UsageWeight[]>('console_usage_weights');
export const saveUsageWeights = (weights: UsageWeight[]) =>
  call<null>('console_save_usage_weights', { p_weights: weights });

export type LedgerPayment = Payment & { shopId: string; business: string };
export type PaymentLedger = { rows: LedgerPayment[]; count: number; collected: number; validCount: number };
export const paymentLedger = (from: string, to: string, query = '', offset = 0, limit = 50) =>
  call<PaymentLedger>('console_payment_ledger', {
    p_from: from,
    p_to: to,
    p_query: query,
    p_offset: offset,
    p_limit: limit,
  });

export type Page<T> = { rows: T[]; count: number };
export type DirectoryDevice = DeviceRow & { shopId: string; business: string; openProblems: number };
export const devicesPage = (shop: string, state: string, query: string, offset: number, limit = 50) =>
  call<Page<DirectoryDevice>>('console_devices_page', {
    p_shop: shop || null,
    p_state: state,
    p_query: query,
    p_offset: offset,
    p_limit: limit,
  });
export const problemsPage = (
  shop: string | null,
  device: string | null,
  open: boolean,
  kind: string,
  query: string,
  offset: number,
  limit = 50,
) =>
  call<Page<Problem>>('console_problems_page', {
    p_shop: shop,
    p_device: device,
    p_open: open,
    p_kind: kind,
    p_query: query,
    p_offset: offset,
    p_limit: limit,
  });
export type ActivityPage = Page<ConsoleAction> & { actors: string[]; kinds: string[] };
export const activityPage = (
  shop: string,
  device: string,
  actor: string,
  kind: string,
  query: string,
  labels: Record<string, string>,
  from: string,
  to: string,
  offset: number,
  limit = 50,
) =>
  call<ActivityPage>('console_activity_page', {
    p_shop: shop || null,
    p_device: device || null,
    p_actor: actor,
    p_kind: kind,
    p_query: query,
    p_labels: labels,
    p_from: from || null,
    p_to: to || null,
    p_offset: offset,
    p_limit: limit,
  });
