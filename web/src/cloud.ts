import { readWindow } from './window-stream.mjs';
import { indexLedger, recoverLedger } from './ledger-verification.mjs';
import { readLedger } from './ledger-download.mjs';
import { sameEvent } from './sale-adjustments.mjs';
import { acknowledgeReviews, blockedWork, projectPending } from './sync-dependencies.mjs';
import { isRefusal, keepRefusals, noteRefusal } from './sync-refusals.mjs';
import {
  mergeChanges,
  needsFullSync,
  verificationDue,
  sameCheckpoint,
  validateDownload,
} from './sync-delta.mjs';
import { trimHistory } from './history-window.mjs';
import { keepChoice, keepCutoff, needsFreshWindow } from './history-keep.mjs';
import { requireConflictReviewer } from './conflict-review';
import { resolveExpenseState } from './expense-conflicts.mjs';
import { checkoutReviewBase, replacePendingCheckout, adoptJobStatus } from './checkout-conflicts.mjs';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { branchFetch, requestBranch, storedBranch } from './device-branch';
import { applyEvent } from './domain.mjs';
import { mutateState, readState, stagedDownload } from './storage';
import { normalizeLedger } from './materials.mjs';
import { resolveMaterialState } from './material-conflicts.mjs';
import { resolveServiceState } from './service-conflicts.mjs';
import { resolveCustomerState } from './customer-conflicts.mjs';
import type {
  CorrectionRequest,
  Ledger,
  Material,
  Service,
  Customer,
  CheckoutEvent,
  LedgerEvent,
  Expense,
  SupervisedEvent,
} from './types';

export class ExpenseSyncConflict extends Error {
  constructor(
    public local: Expense,
    public remote: Expense | null,
    public cloud: Ledger,
  ) {
    super('This expense or its material units changed on another device. Review it before continuing sync.');
  }
}
export class MaterialSyncConflict extends Error {
  constructor(
    public local: Material,
    public remote: Material,
  ) {
    super('This material was changed on another device. Choose which version to keep.');
  }
}

export class ServiceSyncConflict extends Error {
  constructor(
    public local: Service,
    public remote: Service | null,
    public materials: Material[],
  ) {
    super(
      'Review this service against the latest business version and base materials before continuing sync.',
    );
  }
}
export class CustomerSyncConflict extends Error {
  constructor(
    public local: Customer,
    public remote: Customer | null,
  ) {
    super('This customer changed on another device. Review both versions before continuing sync.');
  }
}
export class CheckoutSyncConflict extends Error {
  constructor(
    public event: CheckoutEvent,
    public cloud: Ledger,
  ) {
    super('Review the pending checkout against the latest prices and customer account.');
  }
}
export class JobSyncConflict extends Error {
  constructor(
    public event: LedgerEvent,
    public cloud: Ledger,
  ) {
    super('This job status changed on another device. Review the latest status.');
  }
}
// A password-reset email link opens the app with type=recovery. Read it before the business
// client consumes the link, so the app can ask for the new password.
export const passwordRecoveryLink =
  typeof window !== 'undefined' &&
  /(^|[#?&])type=recovery(&|$)/.test(window.location.hash + window.location.search);
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
// Only the business client may adopt a session from an email link. If both clients read
// the same link they would share one single-use refresh token and sign each other out.
// Staff requests say which branch the device works in (device-branch.ts).
export const supabase =
  url && key
    ? createClient(url, key, { auth: { detectSessionInUrl: false }, global: { fetch: branchFetch } })
    : null;
// Business identity remains signed in while the operational staff session changes.
export const businessAuth =
  url && key ? createClient(url, key, { auth: { storageKey: 'printshopledger-business-auth' } }) : null;
// The developer console signs in on its own, never with a business's account.
export const consoleAuth =
  url && key ? createClient(url, key, { auth: { storageKey: 'printshopledger-console-auth' } }) : null;

/** The server function that applies a kind of change. */
function rpcFor(kind: string) {
  if (
    kind === 'job.due_changed' ||
    kind.startsWith('payee.') ||
    kind.startsWith('account.') ||
    kind.startsWith('repeat.')
  )
    return 'apply_operations_event';
  if (kind.startsWith('team.')) return 'apply_team_event';
  if (kind.startsWith('count.')) return 'apply_stock_count_event';
  if (kind.startsWith('partner.')) return 'apply_partner_event';
  if (kind.startsWith('expense.')) return 'apply_expense_event';
  if (kind.startsWith('quotation.')) return 'apply_quotation_event';
  const exact: Record<string, string> = {
    'customer.reminded': 'apply_reminder_event',
    'checkout.completed': 'apply_checkout_event',
    'job.status_changed': 'apply_job_status_event',
    'job.material_used': 'apply_job_material_event',
    'job.extra_materials_set': 'apply_job_extra_materials_event',
    'job.materials_checked': 'apply_job_check_event',
    'job.materials_corrected': 'apply_job_material_correction_event',
    'job.material_correction_decided': 'apply_job_material_correction_event',
    'job.held': 'apply_job_hold_event',
    'job.resumed': 'apply_job_hold_event',
    'job.done_recorded': 'apply_job_handover_event',
    'job.handed_over': 'apply_job_handover_event',
    'job.handover_removed': 'apply_job_handover_event',
    'service.display_set': 'apply_service_display_event',
    'customer.called_as_set': 'apply_customer_called_as_event',
  };
  if (exact[kind]) return exact[kind];
  if (kind.startsWith('customer.')) return 'apply_customer_event';
  if (kind.startsWith('material.')) return 'apply_material_event';
  if (kind.startsWith('service.')) return 'apply_service_event';
  return 'apply_ledger_event';
}
// Never let an unavailable verifier block ordinary sync or repeatedly hammer the server.
const verifyAfter = new Map<string, number>();
async function verifyCopy(
  db: SupabaseClient,
  shopId: string,
  branch: string,
  scope: string,
  before: Awaited<ReturnType<typeof readState>>,
  cutoff: string | null,
  check: () => Promise<void>,
) {
  if (!verificationDue(before) || (verifyAfter.get(scope) ?? 0) > Date.now()) return null;
  try {
    const local = await indexLedger(before.ledger);
    await check();
    const { data, error } = await db.functions.invoke('ledger-verify', {
      headers: { 'x-psl-branch': branch },
      body: { shopId, cutoff, known: [...local.blocks.keys()] },
    });
    if (error) throw error;
    const result = await recoverLedger(local, data, before.syncCursor);
    validateDownload(result, true);
    if ((result.ledger.historySummary?.cutoff ?? null) !== cutoff) throw Error('History window changed.');
    verifyAfter.delete(scope);
    return { data: result, error: null };
  } catch {
    verifyAfter.set(scope, Date.now() + 60 * 60 * 1000);
    return null;
  }
}
async function synchronize(scope: string, shopId: string, db: SupabaseClient = supabase!) {
  if (!db || !navigator.onLine) throw Error('Connect to the internet to sync.');
  const check = async () => {
    const { data, error } = await db.auth.getSession();
    // An ended sign-in (expired or signed out elsewhere) is not someone else signing in (audit C-5).
    if (error || !data.session) throw Error('Your sign-in has ended. Sign in again to sync this workspace.');
    if (data.session.user.id !== scope.split(':')[0])
      throw Error('Your sign-in changed. Sign in again before syncing this workspace.');
  };
  await check();
  let state = await readState(scope);
  // The entire sync uses one location, including conflict review and window downloads.
  // A remembered user's queue must never inherit the foreground user's location.
  const branch = db === supabase ? requestBranch() : (state.cacheBranch ?? storedBranch(scope) ?? 'main');

  if (state.pending.length && state.cacheBranch && state.cacheBranch !== branch)
    throw Error('Return to the original branch to sync its waiting work.');
  const conflictIds = Object.keys(state.syncConflicts ?? {});
  if (conflictIds.length) {
    const { data, error } = await db
      .rpc('list_sync_conflicts', { p_shop: shopId, p_events: conflictIds })
      .setHeader('x-psl-branch', branch)
      .abortSignal(AbortSignal.timeout(30000));
    if (error) throw Error(error.message);
    await check();
    const known = new Set((data as RemoteConflict[]).map((item) => item.event_id));
    for (const id of conflictIds.filter((id) => !known.has(id))) {
      const event = state.pending.find((item) => item.id === id);
      if (!event) continue;
      const { error: uploadError } = await db
        .rpc('submit_sync_conflict', { p_shop: shopId, p_event: event, p_message: state.syncConflicts![id] })
        .setHeader('x-psl-branch', branch)
        .abortSignal(AbortSignal.timeout(30000));
      // A kind of change the remote review cannot take yet stays held on this device (it is shown
      // there for review) and does not stop the rest of the work from syncing.
      if (uploadError && /Invalid conflict operation/.test(uploadError.message)) continue;
      if (uploadError)
        throw Error('Could not send the held operation for remote review: ' + uploadError.message);
      await check();
    }
    const resolved = new Set(
      (data as RemoteConflict[]).filter((item) => item.status === 'resolved').map((item) => item.event_id),
    );
    if (resolved.size) {
      const latest = (await downloadCopy(db, shopId, branch, check)).data.ledger;
      await check();
      state = await mutateState(scope, (current) =>
        acknowledgeReviews(
          current,
          normalizeLedger(latest),
          (data as RemoteConflict[]).filter((item) => resolved.has(item.event_id)),
        ),
      );
    }
  }
  for (const event of state.pending) {
    await check();
    const current = await readState(scope);
    if (!current.pending.some((item) => item.id === event.id) || blockedWork(current).eventIds.has(event.id))
      continue;
    const { error } = await db
      .rpc(rpcFor(event.kind), { p_shop: shopId, p_event: event })
      .setHeader('x-psl-branch', branch)
      .abortSignal(AbortSignal.timeout(30000));
    // A team work record the server refuses (Team work switched off meanwhile, a rule it breaks) is
    // set aside with its reason so the rest still syncs: it records who did work, not money or stock.
    if (
      error &&
      event.kind.startsWith('team.') &&
      !event.kind.startsWith('team.payout') &&
      /^(P0001|PT409|42501)$/.test(error.code ?? '')
    ) {
      await check();
      await mutateState(scope, (current) => ({
        ...current,
        pending: current.pending.filter((item) => item.id !== event.id),
        teamRefused: [
          ...(current.teamRefused ?? []).slice(-49),
          {
            kind: event.kind,
            jobId: (event.data as { jobId?: string }).jobId,
            message: error.message,
            at: new Date().toISOString(),
          },
        ],
      }));
      continue;
    }
    // A change the server keeps refusing (not the network, not access) is held for review after
    // 5 refusals over 30 minutes, so it no longer stops everything else (sync-refusals.mjs).
    const refused = { tooOften: false };
    if (error && !['PT409', '40001', 'P0002'].includes(error.code) && isRefusal(error)) {
      await check();
      await mutateState(scope, (current) => {
        const noted = noteRefusal(current.syncRefusals, event.id, error.message);
        refused.tooOften = noted.hold;
        return { ...current, syncRefusals: noted.refusals };
      });
    }
    if (error && (['PT409', '40001', 'P0002'].includes(error.code) || refused.tooOften)) {
      // Upload only after the server rejects an operation, and persist the hold before proceeding.
      await check();
      await mutateState(scope, (current) => ({
        ...current,
        syncConflicts: { ...current.syncConflicts, [event.id]: error.message },
      }));
      const { error: uploadError } = await db
        .rpc('submit_sync_conflict', { p_shop: shopId, p_event: event, p_message: error.message })
        .setHeader('x-psl-branch', branch)
        .abortSignal(AbortSignal.timeout(30000));
      // A kind remote review cannot take stays held on this device, as above.
      if (uploadError && /Invalid conflict operation/.test(uploadError.message)) continue;
      if (uploadError)
        throw Error(
          'Could not send the conflict for remote review: ' +
            uploadError.message +
            '. Pending work is saved locally.',
        );
      await check();
      continue;
    }
    if (error) throw Error('Sync paused: ' + error.message + '. Your pending work is still saved locally.');
    await check();
    await mutateState(scope, (current) => {
      const pending = current.pending.filter((item) => item.id !== event.id);
      return {
        ...current,
        pending,
        syncRefusals: keepRefusals(
          current.syncRefusals,
          pending.map((item) => item.id),
        ),
      };
    });
  }
  await check();
  // Download only what changed since the last sync when this device's copy is exactly the
  // business copy; otherwise (first sync, unsent or held work) everything.
  const before = await readState(scope);
  // A device keeping recent history only (My Account → This device) downloads its full copy
  // trimmed by the server; switching between that and Everything downloads everything again.
  const history = keepChoice(scope);
  const cutoff = keepCutoff(history);
  const full =
    before.cacheBranch !== branch ||
    needsFullSync(before) ||
    !!cutoff !== !!before.ledger.historySummary?.cutoff;
  const verified = full ? null : await verifyCopy(db, shopId, branch, scope, before, cutoff, check);
  await check();
  const { data, error } =
    verified ??
    (full
      ? cutoff
        ? await windowCopy(scope, shopId, cutoff, db, branch, check)
        : await downloadCopy(db, shopId, branch, check, scope)
      : await db
          .rpc('get_ledger_changes', {
            p_shop: shopId,
            p_since: before.syncCursor,
            p_slim: true,
          })
          .setHeader('x-psl-branch', branch)
          .abortSignal(AbortSignal.timeout(60000)));
  if (error) throw Error(error.message);
  await check();
  const now = new Date().toISOString();
  const result = data as { cursor: string; full: boolean; ledger: Partial<Ledger> };
  validateDownload(result, full, before.syncCursor);
  return mutateState(scope, (current) => {
    if (!sameCheckpoint(before, current) || history !== keepChoice(scope))
      throw Error('The saved workspace changed during download. Retry sync.');
    if (current.pending.length && current.cacheBranch && current.cacheBranch !== branch)
      throw Error('Branch changed during sync. Refresh before continuing.');
    if (result.full) {
      // A removal or permission change may turn an incremental request into a
      // replacement. Apply the same retention rule as ledger-window before saving it.
      const cloud = normalizeLedger(result.ledger as Ledger);
      const copy = !verified && !full && cutoff ? trimHistory(cloud, cutoff).ledger : cloud;
      return {
        ...current,
        cacheBranch: branch,
        // (Again after waiting work is put back: it may bring rows from the older copy.)
        ledger: normalizeLedger(projectPending(copy, current) as Ledger),
        syncCursor: result.cursor,
        fullSyncAt: verified ? current.fullSyncAt : now,
        lastVerifiedAt: now,
        lastSynced: now,
      };
    }
    // Work started on this device while the changes were downloading: keep the cursor, so the
    // next sync (which sends that work) downloads these changes again with everything else.
    if (current.pending.length || Object.keys(current.syncConflicts ?? {}).length) return current;
    // A change to a record older than this device keeps: download the recent copy again next time.
    if (needsFreshWindow(current.ledger, result.ledger)) {
      const { fullSyncAt: _full, ...rest } = current;
      return rest;
    }
    return {
      ...current,
      ledger: normalizeLedger(
        mergeChanges(current.ledger, result.ledger as unknown as Record<string, unknown[]>) as Ledger,
      ),
      syncCursor: result.cursor,
      lastSynced: now,
    };
  });
}
/** Stock between locations (Materials → Stock requests): each a server function, synced after. */
async function stockCall(name: string, args: Record<string, unknown>) {
  if (!supabase) throw Error('Sign in to move stock between locations.');
  const { error } = await supabase.rpc(name, args);
  if (error) throw Error(error.message);
}
export const requestStock = (
  shopId: string,
  materialId: string,
  from: string,
  quantity: number,
  note: string,
) =>
  stockCall('request_stock', {
    p_shop: shopId,
    p_id: crypto.randomUUID(),
    p_material: materialId,
    p_from: from,
    p_quantity: quantity,
    p_note: note,
  });
export const answerStockRequest = (
  shopId: string,
  id: string,
  send: boolean,
  quantity: number | null,
  reply: string,
  cost: { unitCost: number; actual: boolean } | null = null,
) =>
  stockCall('answer_stock_request', {
    p_shop: shopId,
    p_id: id,
    p_send: send,
    p_quantity: quantity,
    p_reply: reply,
    ...(cost ? { p_unit_cost: cost.unitCost, p_actual_cost: cost.actual } : {}),
  });
export const cancelStockRequest = (shopId: string, id: string) =>
  stockCall('cancel_stock_request', { p_shop: shopId, p_id: id });
// A transfer keeps its operation ID until the server answers, so sending the same transfer again
// after a lost answer does not move the stock twice (the server finds it already made). The ID is
// kept on the device for 15 minutes, so this holds after the app is closed or reloaded too.
const TRANSFERS_KEY = 'printshopledger-transfers-sent';
const TRANSFER_KEEP_MS = 15 * 60 * 1000;
type SentTransfers = Record<string, { id: string; at: number }>;
function sentTransfers(): SentTransfers {
  try {
    const all = JSON.parse(localStorage.getItem(TRANSFERS_KEY) ?? '{}') as SentTransfers;
    const now = Date.now();
    return Object.fromEntries(Object.entries(all).filter(([, v]) => v && now - v.at < TRANSFER_KEEP_MS));
  } catch {
    return {};
  }
}
function keepTransfers(all: SentTransfers) {
  try {
    localStorage.setItem(TRANSFERS_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable: the ID is still kept for this session below.
  }
}
const transfersSent = new Map<string, string>();
export async function transferStock(
  shopId: string,
  materialId: string,
  from: string,
  to: string,
  quantity: number,
  reason: string,
  cost: { unitCost: number; actual: boolean } | null = null,
) {
  const key = JSON.stringify([shopId, materialId, from, to, quantity, reason]);
  const saved = sentTransfers();
  const operation = transfersSent.get(key) ?? saved[key]?.id ?? crypto.randomUUID();
  transfersSent.set(key, operation);
  keepTransfers({ ...saved, [key]: { id: operation, at: saved[key]?.at ?? Date.now() } });
  await stockCall('transfer_stock', {
    p_operation: operation,
    p_shop: shopId,
    p_material: materialId,
    p_from: from,
    p_to: to,
    p_quantity: quantity,
    p_reason: reason,
    ...(cost ? { p_unit_cost: cost.unitCost, p_actual_cost: cost.actual } : {}),
  });
  transfersSent.delete(key);
  const { [key]: _done, ...rest } = sentTransfers();
  keepTransfers(rest);
}

/**
 * The business's whole history, for a report on a device that keeps recent history only. It is
 * held in memory for that report and never saved, so the device keeps its shorter copy; work not
 * yet sent from this device is included, as in the saved copy.
 */
export async function fetchFullLedger(scope: string, shopId: string): Promise<Ledger> {
  if (!supabase) throw Error('Sign in to load earlier records.');
  const { data } = await downloadCopy(supabase, shopId, requestBranch());
  const result = data as { ledger: Partial<Ledger> };
  return projectPending(normalizeLedger(result.ledger as Ledger), await readState(scope)) as Ledger;
}
export type RemoteConflict = {
  event_id: string;
  actor_id: string;
  actor_label: string;
  source: LedgerEvent;
  message: string;
  status: 'pending' | 'resolved';
  submitted_at: string;
  resolved_at: string | null;
  reviewer_label: string | null;
  decision: string | null;
  reason: string | null;
  replacements: LedgerEvent[] | null;
};
export async function listRemoteConflicts(scope: string, shopId: string) {
  const client = await requireConflictReviewer(supabase!, scope, shopId);
  const { data, error } = await client
    .rpc('list_sync_conflicts', { p_shop: shopId })
    .abortSignal(AbortSignal.timeout(30000));
  if (error) throw Error(error.message);
  return data as RemoteConflict[];
}
export async function getRemoteConflict(scope: string, shopId: string, eventId: string, summaryOnly = false) {
  const client = await requireConflictReviewer(supabase!, scope, shopId);
  const { data, error } = await client
    .rpc('get_sync_conflict', { p_shop: shopId, p_event: eventId })
    .setHeader('x-psl-review', 'summary')
    .abortSignal(AbortSignal.timeout(30000));
  if (error) throw Error(error.message);
  if (summaryOnly)
    return { conflict: data.conflict as RemoteConflict, token: data.token as string, ledger: null };
  const ledger = data.ledger ?? (await downloadCopy(client, shopId, requestBranch())).data.ledger;
  return { ...data, ledger: normalizeLedger(ledger) } as {
    conflict: RemoteConflict;
    ledger: Ledger;
    token: string;
  };
}
export async function resolveRemoteConflict(
  scope: string,
  shopId: string,
  eventId: string,
  token: string,
  replacements: LedgerEvent[],
  reason: string,
) {
  const client = await requireConflictReviewer(supabase!, scope, shopId);
  const { error } = await client
    .rpc('resolve_sync_conflict', {
      p_shop: shopId,
      p_event: eventId,
      p_token: token,
      p_replacements: replacements,
      p_reason: reason,
    })
    .abortSignal(AbortSignal.timeout(30000));
  if (error) throw Error(error.message);
}

async function downloadCopy(
  db: SupabaseClient,
  shopId: string,
  branch: string,
  check = async () => {},
  scope?: string,
  progress?: (count: number) => void,
) {
  const data = await readLedger(
    db,
    shopId,
    branch,
    check,
    scope ? stagedDownload(scope, shopId, branch) : null,
    progress,
  );
  return { data, error: null };
}
/** The recent-history copy from the ledger-window server function (same shape as a full sync). */
async function windowCopy(
  scope: string,
  shopId: string,
  cutoff: string,
  db: SupabaseClient,
  branch: string,
  check: () => Promise<void>,
  progress?: (count: number) => void,
) {
  const cache = stagedDownload(scope, shopId, JSON.stringify([branch, cutoff]));
  const { data, error } = await readWindow(
    cache,
    cutoff,
    (known: string[]) =>
      db.functions.invoke('ledger-window', {
        headers: { 'x-psl-branch': branch },
        body: { shopId, cutoff, stream: true, known },
      }),
    check,
    progress,
  );
  if (!error) return { data, error: null };
  let message = error.message;
  const response = (error as { context?: Response }).context;
  if (response)
    try {
      message = (await response.json()).error || message;
    } catch {}
  if (/statement timeout/i.test(message)) {
    const { data } = await downloadCopy(db, shopId, branch, check);
    return {
      data: { ...data, ledger: trimHistory(normalizeLedger(data.ledger), cutoff).ledger },
      error: null,
    };
  }
  return { data: null, error: { message } };
}
/** Sync all: the next sync downloads the whole business again instead of only the changes. */
export const requestFullSync = (scope: string) =>
  mutateState(scope, ({ fullSyncAt: _full, ...current }) => current);
/** Commit a switch only after the destination returns a complete, usable copy. */
export async function downloadBranch(
  scope: string,
  shopId: string,
  branch: string,
  progress?: (count: number) => void,
) {
  if (!navigator.onLine || !navigator.locks || !supabase) throw Error('Connect to switch branches.');
  const db = supabase;
  return navigator.locks.request(`printshopledger-sync:${scope}`, async () => {
    const check = async () => {
      if ((await db.auth.getSession()).data.session?.user.id !== scope.split(':')[0])
        throw Error('Your sign-in changed. Sign in again.');
    };
    await check();
    const history = keepChoice(scope);
    const cutoff = keepCutoff(history);
    const { data, error } = cutoff
      ? await windowCopy(scope, shopId, cutoff, db, branch, check, progress)
      : await downloadCopy(db, shopId, branch, check, scope, progress);
    if (error) throw Error(error.message);
    validateDownload(data, true);
    await check();
    const now = new Date().toISOString();
    return mutateState(scope, (current) => {
      if (history !== keepChoice(scope)) throw Error('History setting changed. Retry the branch switch.');
      if (current.pending.length || Object.keys(current.syncConflicts ?? {}).length)
        throw Error('Finish syncing this branch before switching.');
      return {
        ...current,
        cacheBranch: branch,
        ledger: normalizeLedger(data.ledger),
        syncCursor: data.cursor,
        fullSyncAt: now,
        lastVerifiedAt: now,
        lastSynced: now,
      };
    });
  });
}

export async function syncLedger(scope: string, shopId: string) {
  if (!navigator.locks) throw new Error('Cloud sync requires a browser with Web Locks support.');
  return navigator.locks.request(`printshopledger-sync:${scope}`, () => synchronize(scope, shopId));
}

/**
 * Remember people on this device (device-people.ts): send another remembered person's waiting work
 * as them, with their own sign-in, while someone else uses the app. Their renewed sign-in is kept
 * (saveSession) before anything is sent, because Supabase replaces it on every renewal.
 * Throws AuthApiError when their sign-in has ended (the caller forgets them).
 */
export async function syncRememberedWork(
  scope: string,
  shopId: string,
  session: { access_token: string; refresh_token: string },
  saveSession: (session: Session) => Promise<void>,
) {
  if (!url || !key || !navigator.locks) return;
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: branchFetch },
  });
  const { data, error } = await db.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  });
  if (error || !data.session) throw error ?? Error('Their sign-in has ended.');
  await saveSession(data.session);
  try {
    return await navigator.locks.request(`printshopledger-sync:${scope}`, () =>
      synchronize(scope, shopId, db),
    );
  } finally {
    // Keep whatever the sync renewed, then let this one-off client go without signing out.
    const { data: after } = await db.auth.getSession();
    if (after.session && after.session.refresh_token !== data.session.refresh_token)
      await saveSession(after.session);
  }
}

export async function resolveCloudMaterial(
  scope: string,
  shopId: string,
  materialId: string,
  choice: 'local' | 'cloud',
  reviewedLocalEvent: string,
  reviewedRemoteEvent: string,
) {
  if (!supabase || !navigator.onLine || !navigator.locks)
    throw new Error('Connect to the internet to resolve this edit.');
  await requireConflictReviewer(supabase, scope, shopId);
  return navigator.locks.request(`printshopledger-sync:${scope}`, async () => {
    const { data: auth, error: authError } = await supabase!.auth.getSession();
    if (authError || auth.session?.user.id !== scope.split(':')[0])
      throw new Error('Your sign-in changed. Sign in again.');
    const { data, error } = await supabase!
      .rpc('get_ledger', { p_shop: shopId })
      .abortSignal(AbortSignal.timeout(60000));
    if (error) throw new Error(error.message);
    const { data: checked } = await supabase!.auth.getSession();
    if (checked.session?.user.id !== scope.split(':')[0])
      throw new Error('Your sign-in changed. Sign in again.');
    return mutateState(scope, (state) => {
      const remote = (data as Ledger).materials.find((item) => item.id === materialId);
      const local = state.ledger.materials.find((item) => item.id === materialId);
      if (!remote || !local) throw new Error('Material no longer available. Sync again.');
      if (remote.lastEventId !== reviewedRemoteEvent || local.lastEventId !== reviewedLocalEvent)
        throw new MaterialSyncConflict(local, remote);
      return resolveMaterialState(
        state,
        normalizeLedger(data as Ledger),
        materialId,
        choice,
        () => crypto.randomUUID(),
        new Date().toISOString(),
      );
    });
  });
}

export async function resolveCloudService(
  scope: string,
  shopId: string,
  serviceId: string,
  choice: 'local' | 'cloud',
  reviewedLocalEvent: string,
  reviewedRemoteEvent: string | null,
  materialId: string | null,
) {
  if (!supabase || !navigator.onLine || !navigator.locks)
    throw new Error('Connect to the internet to resolve this service.');
  await requireConflictReviewer(supabase, scope, shopId);
  return navigator.locks.request(`printshopledger-sync:${scope}`, async () => {
    const { data: auth, error: authError } = await supabase!.auth.getSession();
    if (authError || auth.session?.user.id !== scope.split(':')[0])
      throw new Error('Your sign-in changed. Sign in again.');
    const { data, error } = await supabase!
      .rpc('get_ledger', { p_shop: shopId })
      .abortSignal(AbortSignal.timeout(60000));
    if (error) throw new Error(error.message);
    const { data: checked, error: checkError } = await supabase!.auth.getSession();
    if (checkError || checked.session?.user.id !== scope.split(':')[0])
      throw new Error('Your sign-in changed. Sign in again.');
    const cloud = normalizeLedger(data as Ledger);
    return mutateState(scope, (state) => {
      const local = state.ledger.services.find((item) => item.id === serviceId);
      const remote = cloud.services.find((item: Service) => item.id === serviceId) ?? null;
      if (!local) throw new Error('Local service is no longer available. Sync again.');
      if (local.lastEventId !== reviewedLocalEvent || (remote?.lastEventId ?? null) !== reviewedRemoteEvent)
        throw new ServiceSyncConflict(local, remote, cloud.materials);
      try {
        return resolveServiceState(
          state,
          cloud,
          serviceId,
          choice,
          materialId,
          () => crypto.randomUUID(),
          new Date().toISOString(),
        );
      } catch (cause) {
        if (cause instanceof Error && /Choose.*(base material|active)/.test(cause.message))
          throw new ServiceSyncConflict(local, remote, cloud.materials);
        throw cause;
      }
    });
  });
}

export async function resolveCloudCustomer(
  scope: string,
  shopId: string,
  customerId: string,
  choice: 'local' | 'cloud',
  reviewedLocalEvent: string | null,
  reviewedRemoteEvent: string | null,
) {
  if (!supabase || !navigator.onLine || !navigator.locks)
    throw new Error('Connect to the internet to resolve this customer.');
  await requireConflictReviewer(supabase, scope, shopId);
  return navigator.locks.request(`printshopledger-sync:${scope}`, async () => {
    const { data: auth, error: authError } = await supabase!.auth.getSession();
    if (authError || auth.session?.user.id !== scope.split(':')[0])
      throw new Error('Your sign-in changed. Sign in again.');
    const { data, error } = await supabase!
      .rpc('get_ledger', { p_shop: shopId })
      .abortSignal(AbortSignal.timeout(60000));
    if (error) throw new Error(error.message);
    const { data: checked, error: checkError } = await supabase!.auth.getSession();
    if (checkError || checked.session?.user.id !== scope.split(':')[0])
      throw new Error('Your sign-in changed. Sign in again.');
    const cloud = normalizeLedger(data as Ledger);
    return mutateState(scope, (state) => {
      const local = state.ledger.customers.find((item) => item.id === customerId);
      const remote = cloud.customers.find((item: Customer) => item.id === customerId) ?? null;
      if (!local) throw new Error('Local customer is no longer available. Sync again.');
      if (local.lastEventId !== reviewedLocalEvent || (remote?.lastEventId ?? null) !== reviewedRemoteEvent)
        throw new CustomerSyncConflict(local, remote);
      return resolveCustomerState(
        state,
        cloud,
        customerId,
        choice,
        () => crypto.randomUUID(),
        new Date().toISOString(),
      );
    });
  });
}

export async function resolvePendingWork(
  scope: string,
  shopId: string,
  eventId: string,
  replacement: CheckoutEvent | null,
  jobId?: string,
) {
  if (!supabase || !navigator.onLine || !navigator.locks)
    throw Error('Connect to the internet to review this pending work.');
  const reviewer = await requireConflictReviewer(supabase, scope, shopId);
  return navigator.locks.request(`printshopledger-sync:${scope}`, async () => {
    const check = async () => {
      const { data, error } = await supabase!.auth.getSession();
      if (error || data.session?.user.id !== scope.split(':')[0])
        throw Error('Your sign-in changed. Sign in again.');
    };
    await check();
    const { data, error } = await supabase!
      .rpc('get_ledger', { p_shop: shopId })
      .abortSignal(AbortSignal.timeout(60000));
    if (error) throw Error(error.message);
    await check();
    const cloud = normalizeLedger(data);
    if (replacement) {
      const { error: approvalError } = await reviewer
        .rpc('approve_checkout_review', { p_shop: shopId, p_event: replacement })
        .abortSignal(AbortSignal.timeout(30000));
      if (approvalError) throw Error(approvalError.message);
      await check();
    }
    return mutateState(scope, (state) => {
      try {
        return replacement
          ? replacePendingCheckout(state, cloud, eventId, replacement)
          : adoptJobStatus(state, cloud, jobId!);
      } catch (cause) {
        const event = state.pending.find((e) => e.id === eventId);
        if (event?.kind === 'checkout.completed') throw new CheckoutSyncConflict(event, cloud);
        throw cause;
      }
    });
  });
}
export { checkoutReviewBase };

export async function resolveCloudExpense(
  scope: string,
  shopId: string,
  expenseId: string,
  choice: 'local' | 'cloud',
  reviewedLocal: string,
  reviewedRemote: string | null,
) {
  if (!supabase || !navigator.onLine || !navigator.locks)
    throw Error('Connect to the internet to review this expense.');
  await requireConflictReviewer(supabase, scope, shopId);
  return navigator.locks.request(`printshopledger-sync:${scope}`, async () => {
    const check = async () => {
      const { data, error } = await supabase!.auth.getSession();
      if (error || data.session?.user.id !== scope.split(':')[0])
        throw Error('Your sign-in changed. Sign in again.');
    };
    await check();
    const { data, error } = await supabase!
      .rpc('get_ledger', { p_shop: shopId })
      .abortSignal(AbortSignal.timeout(60000));
    if (error) throw Error(error.message);
    await check();
    const cloud = normalizeLedger(data);
    return mutateState(scope, (state) => {
      const local = state.ledger.expenses.find((item) => item.id === expenseId),
        remote = cloud.expenses.find((item: Expense) => item.id === expenseId) ?? null;
      if (!local) throw Error('Local expense no longer exists.');
      if (local.lastEventId !== reviewedLocal || (remote?.lastEventId ?? null) !== reviewedRemote)
        throw new ExpenseSyncConflict(local, remote, cloud);
      return resolveExpenseState(state, cloud, expenseId, choice, () => crypto.randomUUID());
    });
  });
}

// Supervisor transactions are online-only. The shared sync lock prevents a second sync
// from projecting an old response over an approved revision.
// requestId: approving a cashier's correction request (the event is the request, refreshed).
export async function saveSupervisedEvent(
  scope: string,
  shopId: string,
  event: SupervisedEvent,
  requestId?: string,
) {
  return saveSupervisedEvents(scope, shopId, [event], requestId);
}
// Several changes saved together or not at all (the parts of a split payment's correction).
export async function saveSupervisedEvents(
  scope: string,
  shopId: string,
  events: SupervisedEvent[],
  requestId?: string,
) {
  const [event] = events;
  if (!event || (events.length > 1 && requestId)) throw Error('Nothing to save.');
  if (!supabase || !navigator.onLine || !navigator.locks) throw Error('Connect to approve this action.');
  await requireConflictReviewer(supabase, scope, shopId);
  await syncLedger(scope, shopId);
  return navigator.locks.request(`printshopledger-sync:${scope}`, async () => {
    const current = await readState(scope);
    if (current.pending.length || Object.keys(current.syncConflicts ?? {}).length)
      throw Error('Finish syncing and resolving pending work before approving this action.');
    const { data: auth, error: authError } = await supabase!.auth.getSession();
    if (authError || auth.session?.user.id !== scope.split(':')[0])
      throw Error('Your sign-in changed. Reopen the workspace.');
    const { data, error } = await (requestId
      ? supabase!.rpc('approve_correction_request', { p_shop: shopId, p_request: requestId, p_event: event })
      : events.length > 1
        ? supabase!.rpc('apply_supervised_events', { p_shop: shopId, p_events: events })
        : supabase!.rpc('apply_supervised_event', { p_shop: shopId, p_event: event })
    ).abortSignal(AbortSignal.timeout(30000));
    if (error) {
      // A network failure can happen after the transaction committed. Confirm its ID
      // before reporting failure; never create another refund automatically.
      const { data: latest, error: readError } = await supabase!
        .rpc('get_ledger', { p_shop: shopId })
        .abortSignal(AbortSignal.timeout(60000));
      const records = readError ? [] : [...(latest?.saleAdjustments ?? []), ...(latest?.materialWaste ?? [])];
      const allSaved = events.every((each) => {
        const found = records.find((r: { id: string }) => r.id === each.id);
        return !!found && sameEvent(found.event, each);
      });
      const { data: confirmedAuth } = await supabase!.auth.getSession();
      if (confirmedAuth.session?.user.id !== scope.split(':')[0])
        throw Error('Your sign-in changed. Reopen the original workspace to confirm the action.');
      if (!allSaved)
        throw Error(
          error.message +
            ' Reopen after syncing if the record changed; retry the same action if confirmation was interrupted.',
        );
      return mutateState(scope, (state) => ({
        ...state,
        ledger: projectPending(normalizeLedger(latest), state),
        lastSynced: new Date().toISOString(),
      }));
    }
    const { data: now } = await supabase!.auth.getSession();
    if (now.session?.user.id !== scope.split(':')[0])
      throw Error('Action saved in the original workspace. Your sign-in changed.');
    return mutateState(scope, (state) => ({
      ...state,
      ledger: projectPending(normalizeLedger(data), state),
      lastSynced: new Date().toISOString(),
    }));
  });
}

// Correction requests (online only): cashiers ask for a correction on their own sale; an Admin or
// higher approves (saveSupervisedEvent with the request ID) or rejects it.
async function requestRpc(name: string, args: Record<string, unknown>): Promise<CorrectionRequest[]> {
  if (!supabase || !navigator.onLine) throw Error('Connect to the internet to use correction requests.');
  const { data, error } = await supabase.rpc(name, args).abortSignal(AbortSignal.timeout(30000));
  if (error) throw Error(error.message);
  return (data ?? []) as CorrectionRequest[];
}
export const listCorrectionRequests = (shopId: string) =>
  requestRpc('list_correction_requests', { p_shop: shopId });
export const submitCorrectionRequest = (shopId: string, event: SupervisedEvent) =>
  requestRpc('submit_correction_request', { p_shop: shopId, p_event: event });
export const withdrawCorrectionRequest = (shopId: string, requestId: string) =>
  requestRpc('withdraw_correction_request', { p_shop: shopId, p_request: requestId });
export const rejectCorrectionRequest = (shopId: string, requestId: string, note: string) =>
  requestRpc('reject_correction_request', { p_shop: shopId, p_request: requestId, p_note: note });
