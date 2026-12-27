import { useRef, useEffect, useMemo, useState, type FormEvent } from 'react';
import Notice from './Notice';
import Icon from '../Icon';
import ResponsiveTable from '../ResponsiveTable';
import './console.css';
import BusinessSettingsPage from '../BusinessSettingsPage';
import { BusinessOptionsContext } from '../BusinessOptionsContext';
import { TermsProvider } from '../Words';
import { defaultBranding, validateBranding } from '../business-branding.mjs';
import type { Branding } from '../useBusinessBranding';
import { currency } from '../receipts.mjs';
import {
  activity,
  activityPage,
  business,
  businesses,
  businessBackup,
  changePassword,
  currentMember,
  setMember,
  signIn,
  signOut,
  team,
  teamAction,
  businessSettings,
  saveBusinessSettings,
  saveStaff,
  staffAction,
  type StaffRow,
  type DeviceRow,
  devices,
  deviceAction,
  type BusinessDetail,
  type BusinessRow,
  type ConsoleAction,
  type ConsoleMember,
  type TeamMember,
  cancelRemoval,
  removal,
  removeBusiness,
  removedBusinesses,
  recoverBusiness,
  type RemovedBusiness,
  requestRemoval,
  resetBusiness,
  restoreBusiness,
  serverBackups,
  type ServerBackup,
} from './console-api';
import ConsoleProblems from './ConsoleProblems';
import { ConsoleDashboard, ConsoleBilling } from './ConsoleDashboard';
import {
  DeviceDirectory,
  ReportPagination,
  useConsoleReport,
  useSearchQuery,
  type DeviceDirectoryFilters,
} from './ConsoleInvestigation';
import ConsoleConfirm from './ConsoleConfirm';
import NewPassword from './NewPassword';
import { deviceState, sortDevices } from './device-status.mjs';
import { businessShows, findBusinesses } from './console-filters.mjs';
import { actionLabels } from './console-labels.mjs';
import { ConsoleUsage } from './ConsoleUsage';
import { Badge, ConsolePlans, ConsoleSubscription, StateBadge } from './ConsoleSubscription';

const when = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('en-NG', {
        timeZone: 'Africa/Lagos',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '—';
const ago = (value: string | null) => {
  if (!value) return 'Never';
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60000);
  if (minutes < 60) return `${Math.max(minutes, 0)} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
};
const kb = (bytes: number) =>
  bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
type DeviceAction = Parameters<typeof deviceAction>[2];
type BusinessShow = keyof typeof businessShows;
type BusinessSort = 'name' | 'activity' | 'sales' | 'renews';
const freshCopyHint = 'The device downloads the business again on its next sync. Unsent work is sent first.';
const failureText = (d: DeviceRow) => {
  const times = d.syncFailures === 1 ? 'sync' : 'syncs in a row';
  const error = d.syncError ? `: ${d.syncError}` : '';
  return `${d.syncFailures} failed ${times}, last ${ago(d.syncFailedAt ?? null)}${error}`;
};

type View =
  | { page: 'dashboard' }
  | { page: 'billing'; tab?: 'payments' | 'subscriptions'; state?: string }
  | { page: 'businesses' }
  | { page: 'business'; id: string; section?: 'subscription' | 'devices'; device?: string }
  | { page: 'devices' }
  | { page: 'plans' }
  | { page: 'problems'; shop?: string; device?: string }
  | { page: 'activity'; shop?: string; device?: string }
  | { page: 'team' };
const readView = (): View => {
  const params = new URLSearchParams(window.location.search);
  const id = params.get('business');
  const page = params.get('page');
  if (id)
    return {
      page: 'business',
      id,
      section:
        params.get('section') === 'subscription'
          ? 'subscription'
          : params.get('section') === 'devices'
            ? 'devices'
            : undefined,
      device: params.get('device') ?? undefined,
    };
  if (page === 'billing')
    return {
      page,
      tab: params.get('tab') === 'payments' ? 'payments' : 'subscriptions',
      state: params.get('state') ?? undefined,
    };
  if (page === 'businesses') return { page };
  if (page === 'activity' || page === 'problems')
    return { page, shop: params.get('shop') ?? undefined, device: params.get('device') ?? undefined };
  if (page === 'team' || page === 'plans' || page === 'devices') return { page };
  return { page: 'dashboard' };
};
const writeView = (view: View) => {
  const params = new URLSearchParams();
  if (view.page === 'business') {
    params.set('business', view.id);
    if (view.section) params.set('section', view.section);
    if (view.device) params.set('device', view.device);
  } else if (view.page !== 'dashboard') {
    params.set('page', view.page);
    if (view.page === 'billing') {
      if (view.tab) params.set('tab', view.tab);
      if (view.state) params.set('state', view.state);
    }
    if (view.page === 'activity' || view.page === 'problems') {
      if (view.shop) params.set('shop', view.shop);
      if (view.device) params.set('device', view.device);
    }
  }
  const query = params.toString();
  window.history.pushState(null, '', `/console${query ? `?${query}` : ''}`);
};

/** The PrintShopLedger developer console: every business, for the platform team only. */
export default function ConsoleApp() {
  const [me, setMe] = useState<ConsoleMember | null | undefined>(undefined);
  const filters = useRef({ query: '', show: '' as BusinessShow, sort: 'name' as BusinessSort, scroll: 0 });
  const deviceFilters = useRef<DeviceDirectoryFilters>({ shop: '', state: '', search: '', offset: 0 });
  const [view, setView] = useState<View>(readView);
  useEffect(() => {
    document.title = 'PrintShopLedger console';
    void currentMember().then(setMe);
    const back = () => setView(readView());
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  const go = (next: View) => {
    writeView(next);
    setView(next);
    window.scrollTo(0, 0);
  };
  if (me === undefined) return <p className="console-loading">Loading the console…</p>;
  if (!me) return <ConsoleSignIn onSignedIn={setMe} />;
  return (
    <div className="console">
      <header className="console-header">
        <div className="console-brand">
          <span className="console-mark" aria-hidden="true">
            P
          </span>
          <span>
            <strong>PrintShopLedger</strong>
            <small>Developer console</small>
          </span>
        </div>
        <nav className="console-nav" aria-label="Console">
          {(
            [
              ['dashboard', 'Dashboard', 'dashboard'],
              ['businesses', 'Businesses', 'customers'],
              ['billing', 'Billing', 'payments'],
              ['devices', 'Devices', 'drawer'],
              ['problems', 'Problems', 'audit'],
              ['plans', 'Plans', 'settings'],
              ['activity', 'Activity log', 'history'],
              ['team', 'Team', 'users'],
            ] as const
          ).map(([page, label, icon]) => (
            <button
              key={page}
              type="button"
              aria-label={label}
              aria-current={
                view.page === page || (page === 'businesses' && view.page === 'business') ? 'page' : undefined
              }
              onClick={() => go({ page } as View)}
            >
              <Icon name={icon} />
              {label}
            </button>
          ))}
        </nav>
        <div className="console-user">
          <span>
            {me.name}
            <small>{me.role === 'owner' ? 'Owner' : 'Support'}</small>
          </span>
          <button
            type="button"
            className="secondary"
            onClick={async () => {
              await signOut();
              window.history.replaceState(null, '', '/console');
              setView({ page: 'dashboard' });
              filters.current = { query: '', show: '', sort: 'name', scroll: 0 };
              deviceFilters.current = { shop: '', state: '', search: '', offset: 0 };
              setMe(null);
            }}
          >
            <Icon name="close" /> Sign out
          </button>
        </div>
      </header>
      <main className="console-main">
        {view.page === 'dashboard' && (
          <ConsoleDashboard
            onBusinesses={(show) => {
              Object.assign(filters.current, {
                query: '',
                show,
                sort: show === 'renewing' ? 'renews' : 'name',
                scroll: 0,
              });
              go({ page: 'businesses' });
            }}
            onBilling={(tab, state) => go({ page: 'billing', tab, state })}
          />
        )}
        {view.page === 'billing' && (
          <ConsoleBilling
            tab={view.tab ?? 'subscriptions'}
            state={view.state ?? ''}
            onTab={(tab, state) => go({ page: 'billing', tab, state })}
            onOpen={(id) => go({ page: 'business', id, section: 'subscription' })}
          />
        )}
        {view.page === 'businesses' && (
          <Businesses
            owner={me.role === 'owner'}
            filters={filters.current}
            onOpen={(id) => go({ page: 'business', id })}
          />
        )}
        {view.page === 'business' && (
          <Business
            key={view.id + ':' + (view.device ?? '')}
            id={view.id}
            owner={me.role === 'owner'}
            onBack={() => go({ page: 'businesses' })}
            onDeviceHistory={(shop, device) => go({ page: 'activity', shop, device })}
          />
        )}
        {view.page === 'plans' && <ConsolePlans owner={me.role === 'owner'} />}
        {view.page === 'devices' && (
          <DeviceDirectory
            filters={deviceFilters.current}
            onOpen={(id, device) => go({ page: 'business', id, section: 'devices', device })}
            onProblems={(shop, device) => go({ page: 'problems', shop, device })}
            onHistory={(shop, device) => go({ page: 'activity', shop, device })}
          />
        )}
        {view.page === 'problems' && (
          <AllProblems
            key={JSON.stringify(view)}
            shopId={view.shop}
            deviceId={view.device}
            onOpenDevice={(id, device) => go({ page: 'business', id, section: 'devices', device })}
            onClear={() => go({ page: 'problems' })}
          />
        )}
        {view.page === 'activity' && (
          <Activity
            key={JSON.stringify(view)}
            initialShop={view.shop}
            device={view.device}
            onClear={() => go({ page: 'activity' })}
          />
        )}
        {view.page === 'team' && <Team me={me} />}
      </main>
    </div>
  );
}

function ConsoleSignIn({ onSignedIn }: { onSignedIn: (me: ConsoleMember) => void }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      onSignedIn(await signIn(String(data.get('email')), String(data.get('password'))));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth">
      <section className="auth-card console-signin">
        <span className="console-mark" aria-hidden="true">
          P
        </span>
        <h1>PrintShopLedger console</h1>
        <p className="muted">
          For the PrintShopLedger team. Sign in with your console email, not a business account.
        </p>
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <label>
              Console email
              <input name="email" type="email" autoComplete="username" required />
            </label>
            <label>
              Password
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
            {error && <p role="alert">{error}</p>}
            <button type="submit">
              <Icon name="account" /> {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </fieldset>
        </form>
        {/* Console audit C-28: a second owner is the way back in, not an email link. */}
        <p className="muted">{forgotText}</p>
      </section>
    </main>
  );
}

function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState(''),
    [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    load()
      .then((value) => live && setData(value))
      .catch((cause) => live && setError(cause instanceof Error ? cause.message : String(cause)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, reload: () => setTick((n) => n + 1) };
}

function Businesses({
  owner,
  onOpen,
  filters,
}: {
  owner: boolean;
  filters: { query: string; show: BusinessShow; sort: BusinessSort; scroll: number };
  onOpen: (id: string) => void;
}) {
  const { data, error, reload } = useLoad(businesses, []);
  const [query, setQuery] = useState(filters.query),
    [show, setShow] = useState<BusinessShow>(filters.show),
    [sort, setSort] = useState<BusinessSort>(filters.sort);
  useEffect(() => {
    Object.assign(filters, { query, show, sort });
  }, [filters, query, show, sort]);
  useEffect(() => {
    if (data && filters.scroll) {
      window.scrollTo(0, filters.scroll);
      filters.scroll = 0;
    }
  }, [data, filters]);
  const shown = useMemo(
    () => findBusinesses(data ?? [], { query, show, sort }) as BusinessRow[],
    [data, query, show, sort],
  );
  return (
    <>
      <section className="panel">
        <div className="toolbar">
          <h2>Businesses</h2>
          <input
            type="search"
            aria-label="Search businesses"
            placeholder="Search by name, email or plan"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value as BusinessShow)}>
            <option value="">All businesses</option>
            <option value="problems">Open problems</option>
            <option value="renewing">Renews in 14 days</option>
            <option value="lapsed">Grace, expired or suspended</option>
            <option value="quiet">Quiet for 7 days</option>
          </select>
          <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as BusinessSort)}>
            <option value="name">Sort: name</option>
            <option value="activity">Sort: latest activity</option>
            <option value="sales">Sort: sales (30 days)</option>
            <option value="renews">Sort: ends soonest</option>
          </select>
        </div>
        {error && <p role="alert">{error}</p>}
        {!data && !error && <p className="muted">Loading…</p>}
        {data && !shown.length && <p className="muted">No businesses match. Clear the search or filter.</p>}
        {data && shown.length > 0 && (
          <ResponsiveTable
            columns={[
              { index: 0, label: 'Business', details: [1, 2, 3, 4] },
              { index: 5, label: 'Sales (30 days)', details: [6, 7] },
            ]}
          >
            <table aria-label="Businesses">
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Subscription</th>
                  <th className="numeric">Staff</th>
                  <th className="numeric">Customers</th>
                  <th className="numeric">Jobs</th>
                  <th className="numeric">Sales (30 days)</th>
                  <th className="numeric">Tokens (30 days)</th>
                  <th>Last activity</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => {
                          filters.scroll = window.scrollY;
                          onOpen(b.id);
                        }}
                      >
                        {b.name}
                      </button>
                      <small>{b.ownerEmail ?? 'No business account'}</small>
                      {!!b.problems && (
                        <small>
                          <Badge tone="bad">
                            {b.problems} open {b.problems === 1 ? 'problem' : 'problems'}
                          </Badge>
                        </small>
                      )}
                    </td>
                    <td>
                      <StateBadge state={b.subscription ?? 'none'} />
                      <small>
                        {b.plan ?? 'No plan'}
                        {b.expiresAt ? ` · until ${when(b.expiresAt).split(',')[0]}` : ''}
                      </small>
                    </td>
                    <td className="numeric">{b.staff}</td>
                    <td className="numeric">{b.customers}</td>
                    <td className="numeric">{b.jobs}</td>
                    <td className="numeric">{currency(b.sales30)}</td>
                    <td className="numeric">{(b.tokens30 ?? 0).toLocaleString('en-NG')}</td>
                    <td>
                      {ago(b.lastActivity)}
                      <small>
                        {b.events7} changes in 7 days
                        {b.devices7 !== undefined ? ` · ${b.devices7} devices` : ''}
                      </small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTable>
        )}
      </section>
      <RemovedBusinesses owner={owner} onRecovered={reload} />
    </>
  );
}

function Business({
  id,
  owner,
  onBack,
  onDeviceHistory,
}: {
  id: string;
  owner: boolean;
  onBack: () => void;
  onDeviceHistory: (shop: string, device: string) => void;
}) {
  const { data, error, reload } = useLoad(() => business(id), [id]);
  const log = useLoad(() => activity(id), [id]);
  if (error)
    return (
      <section className="panel">
        <p role="alert">{error}</p>
        <button type="button" className="secondary" onClick={onBack}>
          <Icon name="restore" /> Back to businesses
        </button>
      </section>
    );
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <BusinessView
      data={data}
      owner={owner}
      log={log.data ?? []}
      logError={log.error}
      onBack={onBack}
      onDeviceHistory={onDeviceHistory}
      onChanged={() => {
        reload();
        log.reload();
      }}
    />
  );
}

function BusinessView({
  data,
  owner,
  log,
  logError,
  onBack,
  onDeviceHistory,
  onChanged,
}: {
  data: BusinessDetail;
  owner: boolean;
  log: ConsoleAction[];
  logError?: string;
  onBack: () => void;
  onDeviceHistory: (shop: string, device: string) => void;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState<
    'overview' | 'settings' | 'staff' | 'devices' | 'subscription' | 'usage' | 'problems'
  >(() => {
    const section = new URLSearchParams(location.search).get('section');
    return (
      (['settings', 'staff', 'devices', 'subscription', 'usage', 'problems'].find((k) => k === section) as
        | 'settings'
        | 'staff'
        | 'devices'
        | 'subscription'
        | 'usage'
        | 'problems'
        | undefined) ?? 'overview'
    );
  });
  // A device opened from a problem or from the global directory.
  const [deviceFocus, setDeviceFocus] = useState<string | null>(() =>
    new URLSearchParams(location.search).get('device'),
  );
  useEffect(() => {
    const url = new URL(location.href);
    if (tab === 'overview') url.searchParams.delete('section');
    else url.searchParams.set('section', tab);
    if (deviceFocus) url.searchParams.set('device', deviceFocus);
    else url.searchParams.delete('device');
    history.replaceState(history.state, '', url);
  }, [tab, deviceFocus]);
  const storage = Object.values(data.storageBytes).reduce((n, b) => n + b, 0);
  const peak = Math.max(1, ...data.daily.map((d) => d.events));
  const staff = data.staff.filter((s) => s.role !== 'developer');
  return (
    <>
      <section className="console-title">
        <button type="button" className="link-button console-back" onClick={onBack}>
          ← All businesses
        </button>
        <div className="console-title-row">
          <h1>{data.name}</h1>
          <BackupButton shopId={data.id} name={data.name} onDone={onChanged} />
        </div>
        <p className="muted">
          {data.ownerEmail ?? 'No business account'} · Joined {when(data.createdAt)} · Settings version{' '}
          {data.settingsVersion ?? '—'} ({when(data.settingsChangedAt)})
        </p>
      </section>
      <div
        className="settings-tabs"
        role="tablist"
        aria-label="Business sections"
        onKeyDown={(event) => {
          const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          if (index < 0) return;
          const next =
            event.key === 'ArrowRight'
              ? (index + 1) % buttons.length
              : event.key === 'ArrowLeft'
                ? (index + buttons.length - 1) % buttons.length
                : event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? buttons.length - 1
                    : -1;
          if (next >= 0) {
            event.preventDefault();
            buttons[next].focus();
            buttons[next].click();
          }
        }}
      >
        {(
          [
            ['overview', 'Overview', 'dashboard'],
            ['settings', 'Business settings', 'settings'],
            ['staff', 'Staff & access', 'users'],
            ['devices', 'Devices', 'drawer'],
            ['subscription', 'Subscription', 'payments'],
            ['usage', 'Usage', 'reports'],
            ['problems', 'Problems', 'audit'],
          ] as const
        ).map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            tabIndex={tab === key ? 0 : -1}
            aria-label={label}
            className={tab === key ? 'active' : 'secondary'}
            onClick={() => {
              setDeviceFocus(null);
              setTab(key);
            }}
          >
            <Icon name={icon} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      {tab === 'settings' && (
        <ConsoleSettings shopId={data.id} businessName={data.name} staff={data.staff} onSaved={onChanged} />
      )}
      {tab === 'staff' && <ConsoleStaff data={data} onChanged={onChanged} />}
      {tab === 'devices' && (
        <ConsoleDevices
          shopId={data.id}
          focus={deviceFocus}
          onChanged={onChanged}
          onHistory={(id) => onDeviceHistory(data.id, id)}
          onProblems={(id) => {
            setDeviceFocus(id);
            setTab('problems');
          }}
        />
      )}
      {tab === 'subscription' && (
        <ConsoleSubscription
          shopId={data.id}
          business={{ name: data.name, ownerEmail: data.ownerEmail }}
          onChanged={onChanged}
        />
      )}
      {tab === 'usage' && <ConsoleUsage shopId={data.id} />}
      {tab === 'problems' && (
        <ConsoleProblems
          key={deviceFocus ?? 'all'}
          shopId={data.id}
          onChanged={onChanged}
          deviceId={deviceFocus}
          onAllDevices={() => setDeviceFocus(null)}
          onOpenDevice={(id) => {
            setDeviceFocus(id);
            setTab('devices');
          }}
        />
      )}
      {tab === 'overview' && (
        <>
          <section className="stats">
            <article>
              <span>Customers</span>
              <strong>{data.records.customers}</strong>
              <small>
                {data.records.jobs} jobs · {data.records.payments} payments
              </small>
            </article>
            <article>
              <span>Catalogue</span>
              <strong>{data.records.services}</strong>
              <small>
                {data.records.materials} stock items · {data.records.stockChanges} stock changes
              </small>
            </article>
            <article>
              <span>Stored in the cloud</span>
              <strong>{kb(storage)}</strong>
              <small>{data.records.events} recorded changes</small>
            </article>
            <article>
              <span>Staff</span>
              <strong>{staff.filter((s) => !s.archived).length}</strong>
              <small>{staff.filter((s) => s.archived).length} archived</small>
            </article>
          </section>
          <section className="panel">
            <h2>Activity, last 30 days</h2>
            <p className="muted">Changes recorded per day (sales, payments, stock, settings…).</p>
            <div
              className="console-bars"
              role="img"
              aria-label="Changes recorded per day over the last 30 days"
            >
              {data.daily.map((d) => (
                <span key={d.day} title={`${d.day}: ${d.events} changes, ${currency(d.sales)} sales`}>
                  <i style={{ height: `${Math.round((d.events / peak) * 100)}%` }} />
                </span>
              ))}
            </div>
            <small className="muted">
              {data.daily[0]?.day} to {data.daily.at(-1)?.day} · busiest day {peak} changes
            </small>
          </section>
          <section className="panel">
            <h2>Staff accounts</h2>
            <ResponsiveTable
              columns={[
                { index: 0, label: 'Name', details: [1, 3] },
                { index: 4, label: 'Status', details: [2] },
              ]}
            >
              <table aria-label="Staff accounts">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Username</th>
                    <th>Role</th>
                    <th>Last activity</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {staff.map((s) => (
                    <tr key={s.id}>
                      <td>{s.name}</td>
                      <td>{s.username}</td>
                      <td>{roleLabel(s.role)}</td>
                      <td>{ago(s.lastActivity)}</td>
                      <td>
                        <StaffStatus staff={s} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ResponsiveTable>
          </section>
          <section className="panel">
            <h2>Console activity for this business</h2>
            {logError ? <p role="alert">{logError}</p> : <ActivityTable rows={log} showBusiness={false} />}
          </section>
          <BusinessData shopId={data.id} name={data.name} owner={owner} onChanged={onChanged} />
          {owner && (
            <RemoveBusiness shopId={data.id} name={data.name} onChanged={onChanged} onRemoved={onBack} />
          )}
        </>
      )}
    </>
  );
}

/** The business's own Business Settings page, saved from the console with every tab. */
function ConsoleSettings({
  shopId,
  businessName,
  staff,
  onSaved,
}: {
  shopId: string;
  businessName: string;
  staff: StaffRow[];
  onSaved: () => void;
}) {
  const { data, error, reload } = useLoad(() => businessSettings(shopId), [shopId]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  // A business that never saved its settings (new, or just reset) starts from the defaults; the first
  // save creates them (console audit C-15).
  const fresh = data.settings === null;
  let settings: Branding;
  try {
    settings = fresh ? { ...defaultBranding(), businessName } : validateBranding(data.settings);
  } catch (cause) {
    return (
      <p role="alert">
        The saved settings could not be read: {cause instanceof Error ? cause.message : String(cause)}
      </p>
    );
  }
  return (
    <BusinessOptionsContext.Provider value={settings.options}>
      <TermsProvider value={settings.terms}>
        {fresh && (
          <p className="notice">
            This business has not saved its settings yet. These are the defaults; saving here creates them.
          </p>
        )}
        <BusinessSettingsPage
          key={fresh ? 0 : data.version}
          settings={settings}
          version={fresh ? 0 : data.version}
          ready
          online
          demo={false}
          modifiedAt={data.modifiedAt ?? undefined}
          accessLevel={5}
          // Which branches each person works in (console audit C-11): Branches lists the staff.
          loadStaff={async () =>
            staff
              .filter((m) => m.userId && m.role !== 'developer')
              .map((m) => ({
                userId: m.userId as string,
                name: m.name,
                role: m.role,
                rank: m.rank,
                archived: m.archived,
              }))
          }
          onSave={async (next, version) => {
            const saved = await saveBusinessSettings(shopId, version, validateBranding(next));
            reload();
            onSaved();
            return saved;
          }}
          onReload={async () => reload()}
        />
      </TermsProvider>
    </BusinessOptionsContext.Provider>
  );
}

const roleOptions = [
  ['cashier', 'Cashier'],
  ['admin', 'Admin'],
  ['manager', 'Manager'],
  ['developer', 'Developer'],
] as const;
const roleLabel = (role: string) =>
  role === 'general_manager' ? 'General Manager' : role[0].toUpperCase() + role.slice(1);

type StaffAsk =
  | { staff: StaffRow; action: 'role'; role: string }
  | { staff: StaffRow; action: 'archive' | 'revoke' };

const forgotText =
  'Forgot your password? Ask another console owner to set a new one under Team → Set password.';
const staffIntro =
  "The console acts as the business's Developer. Which pages each role can open is set under Business " +
  'settings → Page access, and which branches each person works in under Business settings → Branches.';

/** One plain status per staff account, with what it means (console audit C-10). */
function StaffStatus({ staff }: { staff: StaffRow }) {
  if (staff.archived)
    return (
      <>
        <Badge tone="muted">Archived</Badge>
        <small>Hidden from lists. Restore first to change anything.</small>
      </>
    );
  if (staff.accessLevel === 0)
    return (
      <>
        <Badge tone="warn">Can't sign in</Badge>
        <small>Account and history kept. Give access to turn it on.</small>
      </>
    );
  return <Badge tone="good">Active</Badge>;
}

const askTitle = (ask: StaffAsk) =>
  ask.action === 'role'
    ? `Change ${ask.staff.name}'s role?`
    : ask.action === 'archive'
      ? `Archive ${ask.staff.name}?`
      : `Remove ${ask.staff.name}'s access?`;
const askAction = (ask: StaffAsk) =>
  ask.action === 'role' ? 'Change role' : ask.action === 'archive' ? 'Archive' : 'Remove access';
const askDone = (ask: StaffAsk) =>
  ask.action === 'role'
    ? `${ask.staff.name} is now ${roleLabel(ask.role)}.`
    : ask.action === 'archive'
      ? `${ask.staff.name} is archived.`
      : `${ask.staff.name} can no longer sign in.`;
const askText = (ask: StaffAsk) =>
  ask.action === 'role'
    ? `${ask.staff.name} goes from ${roleLabel(ask.staff.role)} to ${roleLabel(ask.role)}. ` +
      'What they can open follows the new role (Business settings → Page access).'
    : ask.action === 'archive'
      ? `${ask.staff.name} can no longer sign in and is hidden from staff lists. ` +
        'Their past work stays, and you can restore them later.'
      : `${ask.staff.name} can no longer sign in. The account and its history stay; ` +
        'Give access turns it on again.';

/** Staff accounts: add, change role, turn access off or on, set a password. */
function ConsoleStaff({ data, onChanged }: { data: BusinessDetail; onChanged: () => void }) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [problem, setProblem] = useState(''),
    [password, setPassword] = useState<StaffRow | null>(null),
    [ask, setAsk] = useState<StaffAsk | null>(null);
  async function act(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    setMessage('');
    setProblem('');
    try {
      await work();
      setMessage(done);
      onChanged();
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  const base = (s: StaffRow) => ({ id: s.id, version: s.version });
  return (
    <>
      <section className="panel">
        <h2>Staff & access</h2>
        <p className="muted">{staffIntro}</p>
        <Notice text={message} />
        {problem && <p role="alert">{problem}</p>}
        <ResponsiveTable
          columns={[
            { index: 0, label: 'Name', details: [2] },
            { index: 1, label: 'Role' },
            { index: 3, label: 'Actions', actions: true },
          ]}
        >
          <table aria-label="Staff accounts">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.staff.map((s) => (
                <tr key={s.id}>
                  <td>
                    {s.name}
                    <small>
                      {s.username} · last active {ago(s.lastActivity)}
                    </small>
                  </td>
                  <td>
                    {s.role === 'general_manager' ? (
                      <span title="The business account. Only its name and username can change.">
                        General Manager
                      </span>
                    ) : (
                      <select
                        aria-label={`Role of ${s.name}`}
                        value={s.role}
                        disabled={busy || s.archived}
                        onChange={(e) => setAsk({ staff: s, action: 'role', role: e.target.value })}
                      >
                        {roleOptions
                          .filter(([value]) => value !== 'developer' || s.role === 'developer')
                          .map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                      </select>
                    )}
                  </td>
                  <td>
                    <StaffStatus staff={s} />
                  </td>
                  <td>
                    <div className="material-actions">
                      {!s.archived && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() =>
                            s.accessLevel === 0
                              ? act(() => saveStaff(data.id, 'grant', base(s)), `${s.name} can sign in.`)
                              : setAsk({ staff: s, action: 'revoke' })
                          }
                        >
                          <Icon name={s.accessLevel === 0 ? 'restore' : 'close'} />{' '}
                          {s.accessLevel === 0 ? 'Give access' : 'Remove access'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          s.archived
                            ? act(() => saveStaff(data.id, 'restore', base(s)), `${s.name} is back.`)
                            : setAsk({ staff: s, action: 'archive' })
                        }
                      >
                        <Icon name={s.archived ? 'restore' : 'archive'} />{' '}
                        {s.archived ? 'Restore' : 'Archive'}
                      </button>
                      {!s.archived && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => setPassword(s)}
                        >
                          <Icon name="account" /> Set password
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTable>
      </section>
      {ask && (
        <ConsoleConfirm
          title={askTitle(ask)}
          action={askAction(ask)}
          reason
          typeToConfirm={ask.staff.role === 'general_manager' ? ask.staff.name : undefined}
          onCancel={() => setAsk(null)}
          onConfirm={async (reason) => {
            const s = ask.staff;
            if (ask.action === 'role')
              await saveStaff(data.id, 'edit', {
                ...base(s),
                name: s.name,
                username: s.username,
                role: ask.role,
                reason,
              });
            else await saveStaff(data.id, ask.action, { ...base(s), reason });
            setAsk(null);
            setProblem('');
            setMessage(askDone(ask));
            onChanged();
          }}
        >
          <p>{askText(ask)}</p>
          {ask.staff.role === 'general_manager' && (
            <p className="danger-text">This is the business owner's account.</p>
          )}
        </ConsoleConfirm>
      )}
      {password && (
        <section className="panel">
          <h2>Set a password for {password.name}</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const target = password;
              void act(
                () =>
                  staffAction({
                    action: 'reset-password',
                    shopId: data.id,
                    memberId: target.id,
                    name: target.name,
                    password: String(f.get('password')),
                  }).then(() => setPassword(null)),
                `New password set for ${target.name}. Tell them in person.`,
              );
            }}
          >
            <fieldset disabled={busy}>
              <NewPassword label="New password" />
              <div className="material-actions">
                <button type="button" className="secondary" onClick={() => setPassword(null)}>
                  <Icon name="close" /> Cancel
                </button>
                <button type="submit">
                  <Icon name="save" /> Set password
                </button>
              </div>
            </fieldset>
          </form>
        </section>
      )}
      <section className="panel">
        <h2>Add staff</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            void act(
              () =>
                staffAction({
                  action: 'create',
                  shopId: data.id,
                  name: String(f.get('name')),
                  username: String(f.get('username')),
                  role: String(f.get('role')),
                  password: String(f.get('password')),
                }).then(() => form.reset()),
              'Staff account added.',
            );
          }}
        >
          <fieldset disabled={busy}>
            <div className="form-grid">
              <label>
                Name
                <input name="name" maxLength={160} required />
              </label>
              <label>
                Username
                <input name="username" maxLength={40} required pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]{2,39}" />
              </label>
              <label>
                Role
                <select name="role" defaultValue="cashier">
                  {roleOptions
                    .filter(([value]) => value !== 'developer')
                    .map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                </select>
              </label>
              <NewPassword label="Starting password" />
            </div>
            <button type="submit">
              <Icon name="add" /> Add staff
            </button>
          </fieldset>
        </form>
      </section>
    </>
  );
}

// Only known safe operational fields are rendered; never dump arbitrary settings or credential payloads.
function ActivityDetails({ row }: { row: ConsoleAction }) {
  const details = row.details ?? {};
  const fields: [string, unknown][] = [];
  if (row.action.startsWith('device.')) fields.push(['Device ID', details.id]);
  if (row.action.startsWith('subscription.')) {
    fields.push(
      ['Receipt', details.receiptNo],
      ['Paid on', details.paidOn],
      ['Method', details.method],
      ['Amount', typeof details.amount === 'number' ? currency(details.amount) : undefined],
      ['Extended to', details.extendedTo],
    );
    for (const side of ['before', 'after'] as const) {
      const value = details[side];
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const v = value as Record<string, unknown>;
        fields.push(
          [side === 'before' ? 'Previous status' : 'New status', v.status],
          [side === 'before' ? 'Previous plan' : 'New plan', v.planId ?? v.plan_id],
          [side === 'before' ? 'Previous end' : 'New end', v.expiresAt ?? v.expires_at],
        );
      }
    }
  }
  if (row.action === 'settings.saved') fields.push(['Settings version', details.version]);
  if (row.action === 'plan.saved')
    fields.push(
      ['Plan', details.name],
      ['Period (days)', details.periodDays],
      ['Price', typeof details.price === 'number' ? currency(details.price) : undefined],
      ['Devices', details.maxDevices],
      ['Branches', details.maxBranches],
    );
  if (row.action.startsWith('business.')) fields.push(['Backup', details.backup], ['Records', details.rows]);
  const shown = fields.filter(
    ([, value]) => (typeof value === 'string' && value !== '') || typeof value === 'number',
  );
  if (!shown.length) return null;
  return (
    <details className="console-details">
      <summary>Details</summary>
      <dl>
        {shown.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{String(value)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function ActivityTable({ rows, showBusiness = true }: { rows: ConsoleAction[]; showBusiness?: boolean }) {
  if (!rows.length) return <p className="muted">Nothing yet.</p>;
  return (
    <ResponsiveTable
      columns={[
        { index: 2, label: 'What', details: [1, ...(showBusiness ? [3] : [])] },
        { index: 0, label: 'When' },
      ]}
    >
      <table aria-label="Console activity">
        <thead>
          <tr>
            <th>When</th>
            <th>Who</th>
            <th>What</th>
            {showBusiness && <th>Business</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td>{when(a.at)}</td>
              <td>{a.actorName}</td>
              <td>
                {actionLabels[a.action] ?? a.action}
                {typeof a.details?.staff === 'string' && a.details.staff && <small>{a.details.staff}</small>}
                {a.action.startsWith('problem.') && typeof a.details?.message === 'string' && (
                  <small>{a.details.message}</small>
                )}
                {typeof a.details?.device === 'string' && a.details.device && (
                  <small>{a.details.device}</small>
                )}
                {Array.isArray(a.details?.changed) && (a.details.changed as string[]).length > 0 && (
                  <small>Changed: {(a.details.changed as string[]).join(', ')}</small>
                )}
                {a.reason && <small>Reason: {a.reason}</small>}
                <ActivityDetails row={a} />
              </td>
              {showBusiness && <td>{a.business ?? '—'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </ResponsiveTable>
  );
}

function Activity({
  initialShop = '',
  device = '',
  onClear,
}: {
  initialShop?: string;
  device?: string;
  onClear: () => void;
}) {
  const [shopId, setShopId] = useState(initialShop),
    [actor, setActor] = useState(''),
    [kind, setKind] = useState(device ? 'device' : ''),
    [search, setSearch] = useState(''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [offset, setOffset] = useState(0);
  const query = useSearchQuery(search);
  const shops = useConsoleReport(businesses, 'activity-businesses');
  const report = useConsoleReport(
    () => activityPage(shopId, device, actor, kind, query, actionLabels, from, to, offset),
    JSON.stringify([shopId, device, actor, kind, query, from, to, offset]),
  );
  const choices = report.data ?? report.previousData;
  return (
    <section className="panel">
      <div className="toolbar console-report-toolbar">
        <h2>Activity log</h2>
        <input
          type="search"
          aria-label="Search activity"
          placeholder="Search actions, reasons, names"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
        />
        <select
          aria-label="Business"
          value={shopId}
          disabled={!!device}
          onChange={(e) => {
            setShopId(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">All businesses</option>
          {shops.data?.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Person"
          value={actor}
          onChange={(e) => {
            setActor(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">Everyone</option>
          {choices?.actors.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <select
          aria-label="Kind"
          value={kind}
          disabled={!!device}
          onChange={(e) => {
            setKind(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">All actions</option>
          {[...new Set([...(choices?.kinds ?? []), ...(device ? ['device'] : [])])].map((k) => (
            <option key={k} value={k}>
              {actionKinds[k] ?? k}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            report.refresh();
            shops.refresh();
          }}
        >
          <Icon name="sync" /> Refresh
        </button>
      </div>
      <div className="console-activity-dates">
        <label>
          From
          <input
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setOffset(0);
            }}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setOffset(0);
            }}
          />
        </label>
      </div>
      {device && (
        <p className="notice">
          Remote action history for this device. These entries record requests, not confirmation that the
          device executed them.{' '}
          <button type="button" className="link-button" onClick={onClear}>
            Show all activity
          </button>
        </p>
      )}
      {shops.error && <p role="alert">Couldn't load the business filter: {shops.error}</p>}
      {report.error && <p role="alert">{report.error}</p>}
      {report.data ? (
        <>
          <ActivityTable rows={report.data.rows} />
          <ReportPagination
            count={report.data.count}
            rows={report.data.rows.length}
            offset={offset}
            onPage={setOffset}
          />
        </>
      ) : (
        !report.error && <p role="status">Loading activity…</p>
      )}
    </section>
  );
}
const actionKinds: Record<string, string> = {
  business: 'Business data',
  staff: 'Staff',
  subscription: 'Subscription',
  settings: 'Settings',
  device: 'Devices',
  problem: 'Problems',
  team: 'Console team',
  plan: 'Plans',
};

function Team({ me }: { me: ConsoleMember }) {
  const { data, error, reload } = useLoad(team, []);
  const [message, setMessage] = useState(''),
    [problem, setProblem] = useState(''),
    [busy, setBusy] = useState(false);
  const owner = me.role === 'owner';
  const [resetting, setResetting] = useState<TeamMember | null>(null);
  async function act(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    setProblem('');
    setMessage('');
    try {
      await work();
      setMessage(done);
      reload();
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <section className="panel">
        <h2>Console team</h2>
        <p className="muted">
          Owners can do everything, including managing the team. Support can assist businesses and manage
          billing. Only owners control the team, recovery, receipt settings and token values. Each person
          signs in with their own console email.
        </p>
        {error && <p role="alert">{error}</p>}
        <Notice text={message} />
        {problem && <p role="alert">{problem}</p>}
        {data && (
          <ResponsiveTable
            columns={
              owner
                ? [
                    { index: 0, label: 'Name', details: [2] },
                    { index: 1, label: 'Role' },
                    { index: 3, label: 'Actions', actions: true },
                  ]
                : [
                    { index: 0, label: 'Name', details: [2] },
                    { index: 1, label: 'Role' },
                  ]
            }
          >
            <table aria-label="Console team">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Status</th>
                  {owner && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {data.map((m: TeamMember) => (
                  <tr key={m.userId}>
                    <td>
                      {m.name}
                      <small>{m.email}</small>
                    </td>
                    <td>{m.role === 'owner' ? 'Owner' : 'Support'}</td>
                    <td>
                      {m.disabled ? (
                        <Badge tone="muted">Turned off</Badge>
                      ) : (
                        <Badge tone="good">Active</Badge>
                      )}
                    </td>
                    {owner && (
                      <td>
                        {m.userId !== me.userId && (
                          <div className="material-actions">
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() =>
                                act(
                                  () =>
                                    setMember({
                                      ...m,
                                      role: m.role === 'owner' ? 'support' : 'owner',
                                    }),
                                  `${m.name} is now ${m.role === 'owner' ? 'support' : 'an owner'}.`,
                                )
                              }
                            >
                              <Icon name="users" /> Make {m.role === 'owner' ? 'support' : 'owner'}
                            </button>
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() =>
                                act(
                                  () => setMember({ ...m, disabled: !m.disabled }),
                                  `${m.name} ${m.disabled ? 'can sign in again' : 'can no longer sign in'}.`,
                                )
                              }
                            >
                              <Icon name={m.disabled ? 'restore' : 'archive'} />{' '}
                              {m.disabled ? 'Turn on' : 'Turn off'}
                            </button>
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() => setResetting(m)}
                            >
                              <Icon name="account" /> Set password
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTable>
        )}
      </section>
      {owner && resetting && (
        <section className="panel">
          <h2>Set a password for {resetting.name}</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const target = resetting;
              void act(
                () =>
                  teamAction({
                    action: 'reset-password',
                    userId: target.userId,
                    password: String(f.get('password')),
                  }).then(() => setResetting(null)),
                `New password set for ${target.name}. Tell them in person.`,
              );
            }}
          >
            <fieldset disabled={busy}>
              <NewPassword label="New password" />
              <div className="material-actions">
                <button type="button" className="secondary" onClick={() => setResetting(null)}>
                  <Icon name="close" /> Cancel
                </button>
                <button type="submit">
                  <Icon name="save" /> Set password
                </button>
              </div>
            </fieldset>
          </form>
        </section>
      )}
      {owner && (
        <section className="panel">
          <h2>Add a team member</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              void act(
                () =>
                  teamAction({
                    action: 'add',
                    name: String(f.get('name')),
                    email: String(f.get('email')),
                    role: String(f.get('role')),
                    password: String(f.get('password')),
                  }).then(() => form.reset()),
                'Team member added. Give them their email and starting password; they can change it here.',
              );
            }}
          >
            <fieldset disabled={busy}>
              <div className="form-grid">
                <label>
                  Name
                  <input name="name" maxLength={80} required />
                </label>
                <label>
                  Console email
                  <input name="email" type="email" required />
                  <small>Not an email that signs in to a business.</small>
                </label>
                <label>
                  Role
                  <select name="role" defaultValue="support">
                    <option value="support">Support</option>
                    <option value="owner">Owner</option>
                  </select>
                </label>
                <NewPassword label="Starting password" />
              </div>
              <button type="submit">
                <Icon name="add" /> Add team member
              </button>
            </fieldset>
          </form>
        </section>
      )}
      <section className="panel">
        <h2>Your password</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const f = new FormData(form);
            // Typed twice, so a typo can't lock you out (console audit C-26).
            if (f.get('password') !== f.get('again')) {
              setProblem('The two passwords are different. Type the same one twice.');
              return;
            }
            void act(
              () => changePassword(String(f.get('password'))).then(() => form.reset()),
              'Your password is changed.',
            );
          }}
        >
          <fieldset disabled={busy}>
            <NewPassword label="New password" />
            <label>
              Type it again
              <input name="again" type="password" minLength={12} autoComplete="new-password" required />
            </label>
            <button type="submit">
              <Icon name="save" /> Change password
            </button>
          </fieldset>
        </form>
      </section>
    </>
  );
}

/** Each phone or computer using the business: who, when, app version, unsent work, History check. */
function ConsoleDevices({
  shopId,
  focus = null,
  onChanged,
  onProblems,
  onHistory,
}: {
  shopId: string;
  focus?: string | null;
  onChanged: () => void;
  onProblems?: (deviceId: string) => void;
  onHistory?: (deviceId: string) => void;
}) {
  const { data, error, reload } = useLoad(() => devices(shopId), [shopId]);
  const problemCount = (id: string) => data?.find((d) => d.id === id)?.openProblems ?? 0;
  useEffect(() => {
    if (focus && data) document.getElementById(`device-${focus}`)?.scrollIntoView({ block: 'center' });
  }, [focus, data]);
  // The device being changed, so its row says so (console audit C-30).
  const [working, setWorking] = useState<string | null>(null),
    [message, setMessage] = useState(''),
    [problem, setProblem] = useState(''),
    [confirm, setConfirm] = useState<{ device: DeviceRow; action: 'sign-out' | 'forget' } | null>(null);
  const busy = !!working;
  async function act(device: DeviceRow, action: DeviceAction, done: string) {
    setWorking(device.id);
    setMessage('');
    setProblem('');
    try {
      await deviceAction(shopId, device.id, action);
      setMessage(done);
      reload();
      onChanged();
    } finally {
      setWorking(null);
    }
  }
  const run = (device: DeviceRow, action: DeviceAction, done: string) =>
    act(device, action, done).catch((cause) =>
      setProblem(cause instanceof Error ? cause.message : String(cause)),
    );
  const freshAsked = (d: DeviceRow) =>
    !!d.freshCopyRequestedAt && (!d.freshCopyDoneAt || d.freshCopyDoneAt < d.freshCopyRequestedAt);
  const list = data ? (sortDevices(data) as DeviceRow[]) : null;
  return (
    <section className="panel">
      <h2>Devices</h2>
      <details className="console-details">
        <summary>How syncing and remote actions work</summary>
        <p>
          Each device shows its last report. Sign-out and fresh copy requests wait until it reconnects. Unsent
          changes stay on the device.
        </p>
      </details>
      <Notice text={message} />
      {(problem || error) && (
        <p role="alert">
          {problem || error}{' '}
          {error && (
            <button type="button" className="link-button" onClick={reload}>
              Try again
            </button>
          )}
        </p>
      )}
      {!data && !error && <p className="muted">Loading…</p>}
      {focus && list && !list.some((d) => d.id === focus) && (
        <p role="status">This device is no longer on the business's device list.</p>
      )}
      {list && !list.length && (
        <p className="muted">No device has reported yet. Devices appear after their next sync.</p>
      )}
      {list && list.length > 0 && (
        <ResponsiveTable
          columns={[
            { index: 0, label: 'Device', details: [1, 2, 3] },
            { index: 4, label: 'Actions', actions: true },
          ]}
        >
          <table aria-label="Devices">
            <thead>
              <tr>
                <th>Device</th>
                <th>Last seen</th>
                <th>Sync</th>
                <th>History check</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((d) => {
                const state = deviceState(d);
                return (
                  <tr key={d.id} className={focus === d.id ? 'console-focus' : undefined}>
                    <td>
                      <span
                        id={`device-${d.id}`}
                        className={focus === d.id ? 'console-device-focus' : undefined}
                      >
                        {d.name || 'Unknown device'}
                      </span>
                      <small>
                        {d.userLabel || 'No staff signed in'} · app {d.appVersion || '—'}
                      </small>
                      {working === d.id && <small role="status">Working…</small>}
                    </td>
                    <td>
                      {ago(d.lastSeen)}
                      <small>
                        <Badge tone={state.tone}>{state.label}</Badge>
                      </small>
                    </td>
                    <td>
                      {d.pending ? `${d.pending} unsent` : 'All sent'}
                      {d.held > 0 && <small className="danger-text">{d.held} waiting for review</small>}{' '}
                      {!!d.syncFailures && <small className="danger-text">{failureText(d)}</small>}
                      <small>Last good sync {ago(d.lastSynced)}</small>
                      {freshAsked(d) && <small>Fresh copy asked {ago(d.freshCopyRequestedAt ?? null)}</small>}
                      {onHistory && (
                        <small>
                          <button type="button" className="link-button" onClick={() => onHistory(d.id)}>
                            Action history
                          </button>
                        </small>
                      )}
                      {onProblems && problemCount(d.id) > 0 && (
                        <small>
                          <button type="button" className="link-button" onClick={() => onProblems(d.id)}>
                            {problemCount(d.id)} open {problemCount(d.id) === 1 ? 'problem' : 'problems'}
                          </button>
                        </small>
                      )}
                    </td>
                    <td>
                      {d.history?.checked
                        ? d.history.differing
                          ? `${d.history.differing} differ`
                          : `All ${d.history.checked} match`
                        : 'Not run yet'}
                      {d.history?.checkedAt && <small>{ago(d.history.checkedAt)}</small>}
                      {d.history?.windows?.length ? (
                        <small>
                          {d.history.windows
                            .map(
                              (w) =>
                                `${w.label} ${w.differing ? `✗ ${w.differing}` : '✓'} (${w.leftOut} older)`,
                            )
                            .join(' · ')}
                        </small>
                      ) : null}
                    </td>
                    <td>
                      <div className="material-actions">
                        {freshAsked(d) ? (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => run(d, 'cancel-fresh-copy', 'Fresh copy cancelled.')}
                          >
                            <Icon name="restore" /> Cancel fresh copy
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            title={freshCopyHint}
                            onClick={() =>
                              run(
                                d,
                                'fresh-copy',
                                `${d.name || 'The device'} downloads a fresh copy the next time it syncs.`,
                              )
                            }
                          >
                            <Icon name="sync" /> Fresh copy
                          </button>
                        )}
                        {state.label === 'Sign-out requested' ? (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => run(d, 'cancel-sign-out', 'Sign-out cancelled.')}
                          >
                            <Icon name="restore" /> Cancel sign-out
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => setConfirm({ device: d, action: 'sign-out' })}
                          >
                            <Icon name="close" /> Sign out
                          </button>
                        )}
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => setConfirm({ device: d, action: 'forget' })}
                        >
                          <Icon name="archive" /> Remove from list
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ResponsiveTable>
      )}
      {confirm && (
        <ConsoleConfirm
          title={
            confirm.action === 'sign-out' ? 'Sign out this device?' : 'Remove this device from the list?'
          }
          action={confirm.action === 'sign-out' ? 'Sign out' : 'Remove from list'}
          onCancel={() => setConfirm(null)}
          onConfirm={async () => {
            const d = confirm.device;
            await act(
              d,
              confirm.action,
              confirm.action === 'sign-out'
                ? `${d.name || 'The device'} will sign out the next time it syncs.`
                : `${d.name || 'The device'} removed from the list. It reappears if used again.`,
            );
            setConfirm(null);
          }}
        >
          <p>
            <strong>{confirm.device.name || 'Unknown device'}</strong>
            {confirm.device.userLabel ? `, used by ${confirm.device.userLabel}` : ''}.
          </p>
          {confirm.action === 'sign-out' ? (
            <p>
              It signs out the next time it syncs. Work it has not sent stays on it and sends after the next
              sign-in{confirm.device.pending ? ` (${confirm.device.pending} unsent now)` : ''}.
            </p>
          ) : (
            <p>
              Only the console's list changes; the device is not signed out and appears again if it is used.
            </p>
          )}
        </ConsoleConfirm>
      )}
    </section>
  );
}

/** Backups of removed businesses: what each held when it went (audit C-18). */
function RemovedBusinesses({ owner, onRecovered }: { owner: boolean; onRecovered: () => void }) {
  const { data, error, reload } = useLoad(removedBusinesses, []);
  const [recovering, setRecovering] = useState<RemovedBusiness | null>(null),
    [message, setMessage] = useState('');
  if (error)
    return (
      <section className="panel">
        <h2>Removed businesses</h2>
        <Notice text={message} />
        <p role="alert">{error}</p>
        <button type="button" className="secondary" onClick={reload}>
          Retry loading backups
        </button>
      </section>
    );
  if (!data?.length && !message) return null;
  return (
    <section className="panel">
      <h2>Removed businesses</h2>
      <Notice text={message} />
      <p className="muted">Each one's records, people and payments, as they were when it was removed.</p>
      <ResponsiveTable
        columns={[
          { index: 0, label: 'Business', details: [1, 2] },
          ...(owner ? [{ index: 3, label: 'Actions', actions: true }] : []),
        ]}
      >
        <table aria-label="Removed businesses">
          <thead>
            <tr>
              <th>Business</th>
              <th>Why</th>
              <th className="numeric">Records</th>
              {owner && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {(data ?? []).map((b) => (
              <tr key={b.id}>
                <td>
                  {b.name}
                  <small>
                    Removed {when(b.madeAt)}
                    {b.madeBy ? ` · ${b.madeBy}` : ''}
                  </small>
                </td>
                <td>{b.reason}</td>
                <td className="numeric">
                  {b.rows.toLocaleString('en-NG')}
                  <small>{kb(b.bytes)}</small>
                </td>
                {owner && (
                  <td>
                    <button type="button" className="text-button" onClick={() => setRecovering(b)}>
                      Bring back
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </ResponsiveTable>
      {recovering && (
        <ConsoleConfirm
          title={`Bring back ${recovering.name}?`}
          action="Bring back"
          reason
          typeToConfirm={recovering.name}
          onCancel={() => setRecovering(null)}
          onConfirm={async (reason) => {
            const result = await recoverBusiness(recovering.id, recovering.name, reason);
            setRecovering(null);
            setMessage(
              `${recovering.name} is back: ${result.rows.toLocaleString('en-NG')} records. It is suspended: ` +
                'set its plan under Subscription. Its people sign in and download it again.',
            );
            reload();
            onRecovered();
          }}
        >
          <p>{recoverText}</p>
        </ConsoleConfirm>
      )}
    </section>
  );
}
const recoverText =
  'Everything in its removal backup goes back under the business: its records, people, devices, plan and ' +
  'payments. It always comes back suspended, with no removal waiting. Each backup can bring a business back once.';

/** Console owners: remove a business, after a 7-day wait that can be cancelled (audit C-18). */
function RemoveBusiness({
  shopId,
  name,
  onChanged,
  onRemoved,
}: {
  shopId: string;
  name: string;
  onChanged: () => void;
  onRemoved: () => void;
}) {
  const { data, error, reload } = useLoad(() => removal(shopId), [shopId]);
  const [asking, setAsking] = useState<'ask' | 'cancel' | 'remove' | null>(null);
  const ready = !!data && Date.parse(data.removableAt) <= Date.now();
  return (
    <section className="panel">
      <h2>Remove business</h2>
      {error && <p role="alert">{error}</p>}
      {data === null && <p className="muted">{removeIntro}</p>}
      {data && (
        <p className="notice">
          Removal asked {when(data.requestedAt)}
          {data.requestedBy ? ` by ${data.requestedBy}` : ''}: {data.reason}. The business is suspended.{' '}
          {ready ? 'It can be removed now.' : `It can be removed from ${when(data.removableAt)}.`}
        </p>
      )}
      <div className="material-actions">
        {data === null && (
          <button type="button" className="secondary danger-text" onClick={() => setAsking('ask')}>
            <Icon name="archive" /> Remove business
          </button>
        )}
        {data && (
          <button type="button" className="secondary" onClick={() => setAsking('cancel')}>
            <Icon name="restore" /> Cancel removal
          </button>
        )}
        {data && (
          <button
            type="button"
            className="secondary danger-text"
            disabled={!ready}
            onClick={() => setAsking('remove')}
          >
            <Icon name="archive" /> Remove now
          </button>
        )}
      </div>
      {asking && (
        <ConsoleConfirm
          title={removeTitles[asking].replace('{name}', name)}
          action={removeActions[asking]}
          reason={asking !== 'remove'}
          typeToConfirm={asking === 'cancel' ? undefined : name}
          onCancel={() => setAsking(null)}
          onConfirm={async (reason) => {
            if (asking === 'ask') await requestRemoval(shopId, name, reason);
            else if (asking === 'cancel') await cancelRemoval(shopId, reason);
            else {
              await removeBusiness(shopId, name);
              setAsking(null);
              onRemoved();
              return;
            }
            setAsking(null);
            reload();
            onChanged();
          }}
        >
          <p>{asking === 'ask' ? removeAskText : asking === 'cancel' ? removeCancelText : removeNowText}</p>
        </ConsoleConfirm>
      )}
    </section>
  );
}
const removeTitles = { ask: 'Remove {name}?', cancel: 'Keep {name}?', remove: 'Remove {name} now?' };
const removeActions = { ask: 'Ask for removal', cancel: 'Keep the business', remove: 'Remove now' };
const removeIntro =
  'Removing a business takes two steps a week apart. Asking suspends it at once; after 7 days a console ' +
  'owner can remove it. Everything it held is kept in a server backup, listed under Removed businesses.';
const removeAskText =
  'The business is suspended now, with a message that it is being closed, and can be removed in 7 days. ' +
  'Until then, Cancel removal puts it back as it was.';
const removeCancelText = 'The removal is cancelled and the subscription goes back to what it was before.';
const removeNowText =
  'Everything this business holds (records, people, devices, plan and payments) is copied into a server ' +
  'backup, then the business is removed. Its people can no longer sign in to it. This cannot be undone ' +
  'from the console.';

/** Server backups and, for console owners, resetting the business's records (audit C-18, C-19). */
function BusinessData({
  shopId,
  name,
  owner,
  onChanged,
}: {
  shopId: string;
  name: string;
  owner: boolean;
  onChanged: () => void;
}) {
  const { data, error, reload } = useLoad(() => serverBackups(shopId), [shopId]);
  const [asking, setAsking] = useState(false),
    [restoring, setRestoring] = useState<ServerBackup | null>(null),
    [message, setMessage] = useState('');
  return (
    <section className="panel">
      <h2>Business data</h2>
      <p className="muted">
        Backups kept on the server. A reset always makes one first. Download backup (at the top) saves a copy
        to this computer.
      </p>
      <Notice text={message} />
      {error && <p role="alert">{error}</p>}
      {data && !data.length && <p className="muted">No server backups yet.</p>}
      {data && data.length > 0 && (
        <ResponsiveTable
          columns={[
            { index: 0, label: 'Backup', details: [1, 2] },
            ...(owner ? [{ index: 3, label: 'Actions', actions: true }] : []),
          ]}
        >
          <table aria-label="Server backups">
            <thead>
              <tr>
                <th>Made</th>
                <th>Why</th>
                <th className="numeric">Records</th>
                {owner && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {data.map((b) => (
                <tr key={b.id}>
                  <td>
                    {when(b.madeAt)}
                    <small>
                      {backupKinds[b.kind]}
                      {b.madeBy ? ` · ${b.madeBy}` : ''}
                    </small>
                  </td>
                  <td>{b.reason || '—'}</td>
                  <td className="numeric">
                    {b.rows.toLocaleString('en-NG')}
                    <small>{kb(b.bytes)}</small>
                  </td>
                  {owner && (
                    <td>
                      <button type="button" className="secondary" onClick={() => setRestoring(b)}>
                        <Icon name="restore" /> Restore
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTable>
      )}
      {owner && (
        <div className="material-actions">
          <button type="button" className="secondary danger-text" onClick={() => setAsking(true)}>
            <Icon name="undo" /> Reset business data
          </button>
        </div>
      )}
      {asking && (
        <ConsoleConfirm
          title={`Reset ${name}?`}
          action="Reset business data"
          reason
          typeToConfirm={name}
          onCancel={() => setAsking(false)}
          onConfirm={async (reason) => {
            const result = await resetBusiness(shopId, name, reason);
            setAsking(false);
            setMessage(
              `${name} is reset. ${result.rows.toLocaleString('en-NG')} records are in a server backup. ` +
                'Its devices download the empty business on their next sync.',
            );
            reload();
            onChanged();
          }}
        >
          <p>{resetText}</p>
        </ConsoleConfirm>
      )}
      {restoring && (
        <ConsoleConfirm
          title={`Restore ${name} from ${when(restoring.madeAt)}?`}
          action="Restore"
          reason
          typeToConfirm={name}
          onCancel={() => setRestoring(null)}
          onConfirm={async (reason) => {
            const result = await restoreBusiness(shopId, restoring.id, name, reason);
            setRestoring(null);
            setMessage(
              `${name} is restored: ${result.rows.toLocaleString('en-NG')} records are back. ` +
                'What it held just before is in a new backup. Its devices download it on their next sync.',
            );
            reload();
            onChanged();
          }}
        >
          <p>{restoreText(restoring)}</p>
        </ConsoleConfirm>
      )}
    </section>
  );
}
const backupKinds: Record<ServerBackup['kind'], string> = {
  reset: 'Before a reset',
  restore: 'Before a restore',
  remove: 'Before removal',
  manual: 'By hand',
};
const restoreText = (b: ServerBackup) =>
  `The business's records are replaced by the ${b.rows.toLocaleString('en-NG')} records in this backup. ` +
  'What it holds now is backed up first, so this can be undone the same way. People, devices, the plan ' +
  'and the console history are not part of a backup and stay as they are.';
const resetText =
  'Sales, payments, receipts, customers, services, products, materials, stock, expenses, quotations, ' +
  'settings and history are removed, after a backup is kept on the server. The business, its people and ' +
  'their sign-ins, its devices, its plan and subscription payments, and this console history stay. ' +
  'It starts again with the default Cash and Bank accounts.';

/** Downloads everything about one business as a single file, for safekeeping. */
function BackupButton({ shopId, name, onDone }: { shopId: string; name: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState('');
  return (
    <div className="console-backup">
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setProblem('');
          try {
            const backup = await businessBackup(shopId);
            const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
            const file = `${
              name
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '') || 'business'
            }-backup-${date}.json`;
            const url = URL.createObjectURL(
              new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' }),
            );
            const link = document.createElement('a');
            link.href = url;
            link.download = file;
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            onDone();
          } catch (cause) {
            setProblem(cause instanceof Error ? cause.message : String(cause));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Icon name="export" /> {busy ? 'Preparing backup…' : 'Download backup'}
      </button>
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}

function AllProblems({
  shopId,
  deviceId,
  onOpenDevice,
  onClear,
}: {
  shopId?: string;
  deviceId?: string;
  onOpenDevice: (shopId: string, deviceId: string) => void;
  onClear: () => void;
}) {
  const { data, error } = useLoad(businesses, []);
  return (
    <>
      {error && <p role="alert">Couldn't load the businesses for the filter: {error}</p>}
      <ConsoleProblems
        shopId={shopId ?? null}
        deviceId={deviceId ?? null}
        businesses={data ?? []}
        onOpenDevice={(id, shop) => onOpenDevice(shop, id)}
        onAllDevices={onClear}
      />
    </>
  );
}
