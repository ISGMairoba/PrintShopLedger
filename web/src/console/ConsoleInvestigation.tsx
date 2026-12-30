import { useEffect, useState } from 'react';
import Icon from '../Icon';
import ResponsiveTable from '../ResponsiveTable';
import { businesses, devicesPage, type DirectoryDevice } from './console-api';
import { Badge } from './ConsoleSubscription';
import { deviceState } from './device-status.mjs';

export const pageSize = 50;
export function useConsoleReport<T>(load: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ data?: T; error?: string; key: string }>({ key: '' });
  const [revision, setRevision] = useState(0);
  const request = JSON.stringify([key, revision]);
  useEffect(() => {
    let current = true;
    load()
      .then((data) => {
        if (current) setState({ data, key: request });
      })
      .catch((cause) => {
        if (current)
          setState({ error: cause instanceof Error ? cause.message : String(cause), key: request });
      });
    return () => {
      current = false;
    };
    // The key contains every input to the request, preventing stale results after navigation.
  }, [request]);
  return {
    ...(state.key === request ? state : {}),
    previousData: state.data,
    refresh: () => setRevision((n) => n + 1),
  };
}

export function useSearchQuery(value: string) {
  const [query, setQuery] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(value.trim()), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return query;
}

export function ReportPagination({
  count,
  offset,
  rows,
  onPage,
}: {
  count: number;
  offset: number;
  rows: number;
  onPage: (offset: number) => void;
}) {
  return (
    <div className="console-ledger-pagination">
      <span>
        {count === 0
          ? '0 results'
          : `${rows ? offset + 1 : 0}–${rows ? Math.min(offset + rows, count) : 0} of ${count.toLocaleString('en-NG')}`}
      </span>
      {(count > pageSize || offset > 0) && (
        <>
          <button
            type="button"
            className="secondary"
            disabled={!offset}
            onClick={() => onPage(Math.max(0, offset - pageSize))}
          >
            Previous
          </button>
          <button
            type="button"
            className="secondary"
            disabled={offset + pageSize >= count}
            onClick={() => onPage(offset + pageSize)}
          >
            Next
          </button>
        </>
      )}
    </div>
  );
}

const ago = (value: string | null) => {
  if (!value) return 'Never';
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 60000));
  return mins < 60
    ? mins + ' min ago'
    : mins < 2880
      ? Math.round(mins / 60) + ' h ago'
      : Math.round(mins / 1440) + ' days ago';
};
export type DeviceDirectoryFilters = { shop: string; state: string; search: string; offset: number };
export function DeviceDirectory({
  filters,
  onOpen,
  onProblems,
  onHistory,
}: {
  filters: DeviceDirectoryFilters;
  onOpen: (shopId: string, deviceId: string) => void;
  onProblems: (shopId: string, deviceId: string) => void;
  onHistory: (shopId: string, deviceId: string) => void;
}) {
  const [shop, setShop] = useState(filters.shop),
    [state, setState] = useState(filters.state),
    [search, setSearch] = useState(filters.search),
    [offset, setOffset] = useState(filters.offset);
  useEffect(() => {
    Object.assign(filters, { shop, state, search, offset });
  }, [filters, shop, state, search, offset]);
  const query = useSearchQuery(search);
  const shops = useConsoleReport(businesses, 'directory-businesses');
  const report = useConsoleReport(
    () => devicesPage(shop, state, query, offset),
    JSON.stringify([shop, state, query, offset]),
  );
  const freshPending = (d: DirectoryDevice) =>
    !!d.freshCopyRequestedAt && (!d.freshCopyDoneAt || d.freshCopyDoneAt < d.freshCopyRequestedAt);
  return (
    <>
      <div className="console-title-row">
        <h1>Devices</h1>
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
      <section className="panel">
        <div className="toolbar console-report-toolbar">
          <input
            type="search"
            aria-label="Search devices"
            placeholder="Device, business, staff or version"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
          />
          <select
            aria-label="Device business"
            value={shop}
            onChange={(e) => {
              setShop(e.target.value);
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
            aria-label="Device status"
            value={state}
            onChange={(e) => {
              setState(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All devices</option>
            <option value="attention">Needs attention</option>
            <option value="failing">Sync failing</option>
            <option value="unsent">Unsent or held work</option>
            <option value="problems">Open problems</option>
            <option value="quiet">Quiet for 24 hours</option>
            <option value="active">In use</option>
            <option value="requests">Pending remote requests</option>
          </select>
        </div>
        <p className="muted">
          Last reported by each device, not a live connection. Open a device to manage its sync or sign-out
          requests.
        </p>
        {shops.error && <p role="alert">Could not load business filter: {shops.error}</p>}
        {report.error && <p role="alert">{report.error}</p>}
        {!report.data && !report.error && <p role="status">Loading devices…</p>}
        {report.data && (
          <>
            {!report.data.rows.length ? (
              <p className="muted">No matching devices on this page.</p>
            ) : (
              <ResponsiveTable
                columns={[
                  { index: 0, label: 'Device', details: [1, 2] },
                  { index: 3, label: 'Sync', details: [4] },
                  { index: 5, label: 'Actions', actions: true },
                ]}
              >
                <table aria-label="All devices">
                  <thead>
                    <tr>
                      <th>Device</th>
                      <th>Business</th>
                      <th>Last seen</th>
                      <th>Sync status</th>
                      <th>Problems</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.data.rows.map((d) => {
                      const status = deviceState(d);
                      return (
                        <tr key={d.shopId + ':' + d.id}>
                          <td>
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => onOpen(d.shopId, d.id)}
                            >
                              {d.name || 'Unknown device'}
                            </button>
                            <small>
                              {d.userLabel || 'No staff signed in'} · app {d.appVersion || '—'}
                            </small>
                          </td>
                          <td>{d.business}</td>
                          <td>
                            <Badge tone={status.tone}>{status.label}</Badge>
                            <small>{ago(d.lastSeen)}</small>
                          </td>
                          <td>
                            {d.pending + d.held
                              ? `${d.pending} unsent · ${d.held} held`
                              : 'No unsent work reported'}
                            <small>Last good sync {ago(d.lastSynced)}</small>
                            {!!d.syncFailures && (
                              <small className="danger-text">
                                {d.syncFailures} failed · {d.syncError || 'Sync error'}
                              </small>
                            )}
                            {freshPending(d) && <small>Fresh copy requested</small>}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => onProblems(d.shopId, d.id)}
                            >
                              {d.openProblems} open {d.openProblems === 1 ? 'problem' : 'problems'}
                            </button>
                          </td>
                          <td>
                            <div className="material-actions">
                              <button
                                type="button"
                                className="secondary"
                                onClick={() => onHistory(d.shopId, d.id)}
                              >
                                <Icon name="history" /> History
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
            <ReportPagination
              count={report.data.count}
              rows={report.data.rows.length}
              offset={offset}
              onPage={setOffset}
            />
          </>
        )}
      </section>
    </>
  );
}
