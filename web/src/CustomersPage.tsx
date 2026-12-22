import { customerInfo } from './customer-privacy.mjs';
import { currency } from './screen-money';
import { partnerCustomers } from './partner-report.mjs';
import { customerList, listName } from './price-lists.mjs';
import { customerBalanceFast } from './balances.mjs';
import { useFeedbackMessage } from './Feedback';
import { counts } from './branches.mjs';
import { useShowMore } from './ShowMore';
import CustomerAccount from './CustomerAccount';
import ResponsiveTable from './ResponsiveTable';
import { auditCells, auditHeaders } from './AuditColumns';
import Icon from './Icon';
import ToolbarActions, { MenuToggle } from './ToolbarActions';
import { useMemo, useState } from 'react';
import Modal from './Modal';
import CustomerEditor from './CustomerEditor';
import { customerCode, customerMatches } from './customers.mjs';
import { customerSummary } from './customer-summary.mjs';

import { SortHeader, useTableSort } from './TableSort';
import type { Customer, CustomerEvent, Ledger, FieldEvent } from './types';
import { useWords } from './Words';
import type { WalletTools } from './BranchWallet';
type Props = {
  walletTools?: WalletTools;
  ledger: Ledger;
  ready: boolean;
  busy: boolean;
  actor: { id: string; label: string };
  onSave: (event: CustomerEvent) => Promise<void>;
  /** Saves a customer's "Called as" name. */
  onSaveField?: (event: FieldEvent) => Promise<void>;
  onRecordPayment: (id: string) => void;
  onStatement?: (id: string) => void;
  /** Give back a customer's unused credit (shown when they have some, for those allowed). */
  onRefundCredit?: (id: string) => void;
  /** The owner's view: each branch's records (customer accounts in every branch). */
  branches?: { id: string; name: string; ledger: Ledger }[];
  /** Open this customer's account records straight away (from Payment Reminders). */
  initialAccountId?: string;
};
const date = (value: string) => new Date(value).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' });
export default function CustomersPage({
  ledger,
  ready,
  busy,
  actor,
  onSave,
  onSaveField,
  onRecordPayment,
  onStatement,
  onRefundCredit,
  branches,
  walletTools,
  initialAccountId = '',
}: Props) {
  const { w } = useWords();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('active');
  const [audit, setAudit] = useState(false);
  const [account, setAccount] = useState<Customer | null>(
    () => ledger.customers.find((c) => c.id === initialAccountId) ?? null,
  );
  const [editor, setEditor] = useState<Customer | 'new' | null>(null);
  const [confirmation, setConfirmation] = useState<Customer | null>(null);
  const [error, setError] = useFeedbackMessage('error');
  const sorting = useTableSort<Customer>('name');
  // Per-customer job counts and wallets, worked out once per screen (not once per customer per sort).
  const jobCounts = useMemo(() => {
    // A device keeping recent history only counts the jobs it left out from historySummary.
    const n = new Map<string, number>(Object.entries(ledger.historySummary?.customerJobs ?? {}));
    for (const item of ledger.jobs) n.set(item.customerId, (n.get(item.customerId) ?? 0) + 1);
    return n;
  }, [ledger.jobs, ledger.historySummary]);
  const jobs = (id: string) => jobCounts.get(id) ?? 0;
  const wallets = new Map<string, number>();
  for (const p of ledger.payments)
    if (counts(ledger, p))
      wallets.set(
        p.customerId,
        (wallets.get(p.customerId) ?? 0) + (p.walletAdded ?? 0) - (p.walletUsed ?? 0),
      );
  const wallet = (id: string) => wallets.get(id) ?? 0;
  const summary = useMemo(
    () => customerSummary(ledger, { balance: (id: string) => customerBalanceFast(ledger, id), wallet }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ledger],
  );
  const inFilter = (customer: Customer) =>
    filter === 'owing'
      ? customerBalanceFast(ledger, customer.id) > 0
      : filter === 'wallet'
        ? wallet(customer.id) > 0
        : filter === 'all' || customer.archived === (filter === 'archived');
  const show = (next: string) => {
    setFilter(next);
    if (next === 'owing' || next === 'wallet')
      sorting.set(next === 'owing' ? 'outstanding' : 'wallet', 'desc');
  };
  const keptFrom = ledger.historySummary?.cutoff;
  const visible = sorting.sortRows(
    ledger.customers.filter(
      (customer) =>
        // With branches: the customers who were added at this branch or bought here.
        customer.workedHere !== false &&
        inFilter(customer) &&
        customerMatches(customer, query, ledger.customers, [
          jobs(customer.id),
          (customerBalanceFast(ledger, customer.id) / 100).toFixed(2),
          currency(customerBalanceFast(ledger, customer.id)),
          currency(wallet(customer.id)),
          (wallet(customer.id) / 100).toFixed(2),
        ]),
    ),
    {
      id: (item) => customerCode(item.id, ledger.customers),
      name: (item) => item.name,
      phone: (item) => item.phone,
      address: (item) => item.address,
      creditLimit: (item) => item.creditLimit,
      wallet: (item) => wallet(item.id),
      jobs: (item) => jobs(item.id),
      outstanding: (item) => customerBalanceFast(ledger, item.id),
      status: (item) => (item.archived ? 'Archived' : 'Active'),
      createdBy: (item) => item.createdByLabel,
      createdAt: (item) => Date.parse(item.createdAt),
      modifiedBy: (item) => item.modifiedByLabel,
      modifiedAt: (item) => Date.parse(item.modifiedAt),
    },
  );
  // Partners (plans/partners.md) and customers on a price list carry a badge.
  const partners = partnerCustomers(ledger);
  const pagedCustomers = useShowMore(visible);
  const heading = (column: string, label: string) => (
    <SortHeader column={column} label={w(label)} sort={sorting} />
  );
  async function changeStatus() {
    if (!confirmation || busy) return;
    setError('');
    try {
      await onSave({
        id: crypto.randomUUID(),
        kind: confirmation.archived ? 'customer.restored' : 'customer.archived',
        data: {
          id: confirmation.id,
          baseVersion: confirmation.version,
          modifiedBy: actor.id,
          modifiedByLabel: actor.label,
          modifiedAt: new Date().toISOString(),
        },
      });
      setConfirmation(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save customer.');
    }
  }
  return (
    <>
      <div className="stats customer-stats">
        <article>
          <span>{w('Customers')}</span>
          <strong>{summary.total}</strong>
          <small>{summary.archived} archived</small>
        </article>
        <article>
          <span>Active this month</span>
          <strong>{summary.activeMonth}</strong>
          <small>
            Bought or paid · this year {summary.activeYear}
            {keptFrom ? ` (records from ${keptFrom})` : ''}
          </small>
        </article>
        <article>
          <span>New this month</span>
          <strong>{summary.newMonth}</strong>
          <small>Last month {summary.newLastMonth}</small>
        </article>
        <article>
          <span>Owing the business</span>
          <strong>{currency(summary.owingTotal)}</strong>
          <small>
            {summary.owingCount} {summary.owingCount === 1 ? 'customer' : 'customers'}
            {summary.owingCount > 0 && (
              <>
                {' · '}
                <button type="button" className="text-button" onClick={() => show('owing')}>
                  Show them
                </button>
              </>
            )}
          </small>
        </article>
        <article>
          <span>Quiet for 90+ days</span>
          <strong>{summary.quiet}</strong>
          <small>Bought before, nothing since: worth a call</small>
        </article>
        <article>
          <span>Wallet credit held</span>
          <strong>{currency(summary.walletTotal)}</strong>
          <small>
            {summary.walletCount} {summary.walletCount === 1 ? 'customer' : 'customers'}
            {summary.walletCount > 0 && (
              <>
                {' · '}
                <button type="button" className="text-button" onClick={() => show('wallet')}>
                  Show them
                </button>
              </>
            )}
          </small>
        </article>
      </div>
      <section className="panel">
        <div className="toolbar customer-toolbar">
          <input
            aria-label="Search customers"
            placeholder="Search any customer field"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select aria-label="Customer status" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
            <option value="all">All customers</option>
            <option value="owing">Owing the business</option>
            <option value="wallet">With wallet credit</option>
          </select>
          <ToolbarActions
            more={
              <MenuToggle pressed={audit} icon="audit" onClick={() => setAudit(!audit)}>
                Audit view
              </MenuToggle>
            }
          >
            <button
              disabled={!ready || busy}
              onClick={() => {
                setEditor('new');
                setError('');
              }}
            >
              <Icon name="add" /> Add customer
            </button>
          </ToolbarActions>
        </div>
        {!ready ? (
          <div className="empty">Loading customers.</div>
        ) : !visible.length ? (
          <div className="empty">
            <h2>
              {query
                ? 'No matching customers'
                : filter === 'archived'
                  ? 'No archived customers'
                  : 'No customers yet'}
            </h2>
            <p>Add a customer with their full name and phone number.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <ResponsiveTable
              columns={[
                { index: 0, label: 'Customer', details: [1, 5] },
                { index: 4, label: 'Outstanding', details: [2, 3] },
                { index: -1, label: 'Actions', actions: true },
              ]}
              extraSortOptions={[
                { key: 'id', label: 'Customer ID' },
                { key: 'phone', label: 'Phone' },
                { key: 'wallet', label: 'Wallet' },
              ]}
            >
              <table className="customers-table">
                <thead>
                  <tr>
                    {heading('name', 'Customer')}
                    {heading('address', 'Address')}
                    {heading('creditLimit', 'Credit limit')}
                    {heading('jobs', 'Jobs')}
                    {heading('outstanding', 'Outstanding · wallet')}
                    {heading('status', 'Status')}
                    {audit && auditHeaders(sorting)}
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedCustomers.shown.map((customer) => (
                    <tr key={customer.id}>
                      <td>
                        <strong>{customerInfo(customer.name)}</strong>
                        {partners.has(customer.id) && <span className="badge badge-branch">Partner</span>}
                        {customerList(customer) && (
                          <span className="badge badge-branch">{listName(customerList(customer))}</span>
                        )}
                        {customer.phone && customer.phone !== customer.name && (
                          <small>{customerInfo(customer.phone)}</small>
                        )}
                        <small className="record-id">{customerCode(customer.id, ledger.customers)}</small>
                      </td>
                      <td>{customerInfo(customer.address || '-')}</td>
                      <td className="cell-fit">{currency(customer.creditLimit)}</td>
                      <td className="cell-fit">{jobs(customer.id)}</td>
                      <td className="cell-fit">
                        {currency(customerBalanceFast(ledger, customer.id))}
                        <small>Wallet: {currency(wallet(customer.id))}</small>
                      </td>
                      <td className="cell-fit">
                        <span className={`badge ${customer.archived ? 'unpaid' : 'paid'}`}>
                          {customer.archived ? 'Archived' : 'Active'}
                        </span>
                      </td>
                      {audit && auditCells(customer, date)}
                      <td>
                        <div className="material-actions">
                          <button className="text-button" onClick={() => setAccount(customer)}>
                            <Icon name="customers" /> Account records
                          </button>
                          {onStatement && (
                            <button className="text-button" onClick={() => onStatement(customer.id)}>
                              <Icon name="reports" /> Statement
                            </button>
                          )}
                          {onRefundCredit && wallet(customer.id) > 0 && (
                            <button
                              className="text-button"
                              disabled={busy}
                              onClick={() => onRefundCredit(customer.id)}
                            >
                              <Icon name="export" /> Refund credit
                            </button>
                          )}
                          {!customer.archived && (
                            <button
                              className="text-button"
                              disabled={busy}
                              onClick={() => setEditor(customer)}
                            >
                              <Icon name="edit" /> Edit
                            </button>
                          )}
                          <button
                            className={`text-button ${customer.archived ? '' : 'danger-text'}`}
                            disabled={busy}
                            onClick={() => {
                              setConfirmation(customer);
                              setError('');
                            }}
                          >
                            <Icon name={customer.archived ? 'restore' : 'archive'} />{' '}
                            {customer.archived ? 'Restore' : 'Archive'}
                          </button>
                          <button
                            className="text-button"
                            disabled={busy || customer.archived}
                            onClick={() => onRecordPayment(customer.id)}
                          >
                            <Icon name="payments" /> Record payment
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ResponsiveTable>
            {pagedCustomers.more}
          </div>
        )}
      </section>
      {account && (
        <CustomerAccount
          walletTools={walletTools}
          customer={account}
          ledger={ledger}
          branches={branches}
          onClose={() => setAccount(null)}
        />
      )}
      {editor && (
        <CustomerEditor
          key={editor === 'new' ? 'new' : editor.id + ':' + editor.version}
          customer={editor === 'new' ? undefined : editor}
          customers={ledger.customers}
          actor={actor}
          busy={busy}
          onSave={onSave}
          onSaveCalledAs={onSaveField}
          onClose={() => setEditor(null)}
        />
      )}
      {confirmation && (
        <Modal
          title={`${confirmation.archived ? 'Restore' : 'Archive'} ${confirmation.name}?`}
          busy={busy}
          onClose={() => setConfirmation(null)}
        >
          {error && (
            <div className="notice" role="alert">
              {error}
            </div>
          )}
          <p>
            {confirmation.archived
              ? 'The customer will be active again.'
              : w(
                  'Their details and existing jobs and payments will be retained. You can restore them later.',
                )}
          </p>
          <div className="material-actions">
            <button
              className={confirmation.archived ? '' : 'danger-button'}
              disabled={busy}
              onClick={() => void changeStatus()}
            >
              <Icon name="archive" />{' '}
              {busy ? 'Saving...' : confirmation.archived ? 'Restore customer' : 'Archive customer'}
            </button>
            <button className="secondary" disabled={busy} onClick={() => setConfirmation(null)}>
              <Icon name="close" /> Cancel
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
