import { useState } from 'react';
import Notice from './Notice';
import Icon from '../Icon';
import ResponsiveTable from '../ResponsiveTable';
import { problemAction, problemsPage, type BusinessRow, type Problem } from './console-api';
import { Badge } from './ConsoleSubscription';
import { ReportPagination, useConsoleReport, useSearchQuery } from './ConsoleInvestigation';

const ago = (value: string) => {
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60000);
  if (minutes < 60) return `${Math.max(minutes, 0)} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} days ago`;
};

/** App errors and failed syncs reported by devices, across businesses or for one. */
export default function ConsoleProblems({
  shopId = null,
  businesses = [],
  onChanged,
  deviceId = null,
  onOpenDevice,
  onAllDevices,
}: {
  shopId?: string | null;
  businesses?: BusinessRow[];
  onChanged?: () => void;
  /** Only this device's problems (console audit C-7). */
  deviceId?: string | null;
  onOpenDevice?: (deviceId: string, shopId: string) => void;
  onAllDevices?: () => void;
}) {
  const [open, setOpen] = useState(true),
    [business, setBusiness] = useState<string>(shopId ?? ''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [problem, setProblem] = useState(''),
    [search, setSearch] = useState(''),
    [offset, setOffset] = useState(0),
    [kind, setKind] = useState<'' | 'error' | 'sync'>('');
  const query = useSearchQuery(search);
  const report = useConsoleReport(
    () => problemsPage(business || null, deviceId, open, kind, query, offset),
    JSON.stringify([business, deviceId, open, kind, query, offset]),
  );
  const list = report.data?.rows ?? null;
  async function act(p: Problem, action: 'resolve' | 'reopen') {
    setBusy(true);
    setMessage('');
    setProblem('');
    try {
      await problemAction(p.id, action);
      setMessage(
        action === 'resolve' ? 'Marked as fixed. It opens again if it happens again.' : 'Opened again.',
      );
      setOffset(0);
      report.refresh();
      onChanged?.();
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  const shown = list;
  const deviceName = deviceId ? (list?.find((p) => p.deviceId === deviceId)?.device ?? 'this device') : '';
  // Inside one business every row is that business, so its column is left out (audit C-6).
  const all = !shopId;
  return (
    <section className="panel">
      <div className="toolbar">
        <h2>Problems</h2>
        <div className="console-filters">
          <input
            type="search"
            aria-label="Search problems"
            placeholder="Search problems"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
          />
          <button type="button" className="secondary" onClick={report.refresh}>
            <Icon name="sync" /> Refresh
          </button>
          <select
            aria-label="Kind of problem"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as '' | 'error' | 'sync');
              setOffset(0);
            }}
          >
            <option value="">Errors and syncs</option>
            <option value="error">Errors only</option>
            <option value="sync">Syncs only</option>
          </select>
          {!shopId && (
            <select
              aria-label="Business"
              value={business}
              onChange={(e) => {
                setBusiness(e.target.value);
                setOffset(0);
              }}
            >
              <option value="">All businesses</option>
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          <div className="settings-tabs" role="tablist" aria-label="Which problems">
            {(
              [
                [true, 'Open'],
                [false, 'All'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={open === value}
                className={open === value ? 'active' : 'secondary'}
                onClick={() => {
                  setOpen(value);
                  setOffset(0);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="muted">
        App errors and failed syncs that devices reported, sent with their next sync. The same problem on the
        same device shows once, with how many times it happened.
      </p>
      <Notice text={message} />
      {deviceId && (
        <p className="notice">
          Only {deviceName}'s problems.{' '}
          {onAllDevices && (
            <button type="button" className="link-button" onClick={onAllDevices}>
              Show every device
            </button>
          )}
        </p>
      )}
      {(problem || report.error) && <p role="alert">{problem || report.error}</p>}
      {!list && !report.error && !problem && <p className="muted">Loading…</p>}
      {shown && !shown.length && (
        <p className="console-empty">
          <Icon name="complete" />{' '}
          {open ? 'No matching open problems on this page.' : 'No matching problems on this page.'}
        </p>
      )}
      {shown && shown.length > 0 && (
        <ResponsiveTable
          columns={[
            { index: 0, label: 'Problem', details: all ? [1, 2] : [1] },
            { index: all ? 3 : 2, label: 'Last seen' },
            { index: all ? 4 : 3, label: 'Actions', actions: true },
          ]}
        >
          <table aria-label="Problems">
            <thead>
              <tr>
                <th>Problem</th>
                {all && <th>Business</th>}
                <th>Device</th>
                <th>Last seen</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id}>
                  <td>
                    <span className="console-problem">
                      <Badge tone={p.resolvedAt ? 'muted' : p.kind === 'sync' ? 'warn' : 'bad'}>
                        {p.resolvedAt ? 'Fixed' : p.kind === 'sync' ? 'Sync' : 'Error'}
                      </Badge>
                      {p.message}
                    </span>
                    <details className="console-details">
                      <summary>Details</summary>
                      <dl>
                        {p.detail?.path && (
                          <>
                            <dt>Page</dt>
                            <dd>{p.detail.path}</dd>
                          </>
                        )}
                        <dt>App version</dt>
                        <dd>{p.appVersion || p.detail?.appVersion || '—'}</dd>
                        {p.detail?.pending !== undefined && (
                          <>
                            <dt>Unsent work</dt>
                            <dd>{p.detail.pending}</dd>
                          </>
                        )}
                        <dt>First seen</dt>
                        <dd>{ago(p.firstAt)}</dd>
                        {p.resolvedAt && (
                          <>
                            <dt>Fixed</dt>
                            <dd>
                              {ago(p.resolvedAt)}
                              {p.resolvedBy ? ` by ${p.resolvedBy}` : ''}
                            </dd>
                          </>
                        )}
                      </dl>
                      {p.detail?.stack && <pre>{p.detail.stack}</pre>}
                    </details>
                  </td>
                  {all && <td>{p.business}</td>}
                  <td>
                    {onOpenDevice && p.deviceId ? (
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => onOpenDevice(p.deviceId, p.shopId)}
                      >
                        {p.device || 'Unknown device'}
                      </button>
                    ) : (
                      p.device || 'Unknown device'
                    )}{' '}
                    <small>{p.userLabel || 'No staff signed in'}</small>
                  </td>
                  <td>
                    {ago(p.lastAt)}
                    <small>{p.count === 1 ? 'Once' : `${p.count.toLocaleString()} times`}</small>
                  </td>
                  <td>
                    <div className="material-actions">
                      {p.resolvedAt ? (
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => act(p, 'reopen')}
                        >
                          <Icon name="restore" /> Open again
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => act(p, 'resolve')}
                        >
                          <Icon name="complete" /> Mark fixed
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTable>
      )}
      {report.data && (
        <ReportPagination
          count={report.data.count}
          rows={report.data.rows.length}
          offset={offset}
          onPage={setOffset}
        />
      )}
    </section>
  );
}
