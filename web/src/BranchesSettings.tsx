import SearchSelect from './SearchSelect';
import { useState } from 'react';
import BranchItemsDialog from './BranchItemsDialog';
import Icon from './Icon';
import { branchesOf, MAIN, newBranchId } from './branches.mjs';
import { businessTypes } from './business-type.mjs';
import type { Service } from './types';

type Branch = {
  id: string;
  name: string;
  address: string;
  phone: string;
  archived: boolean;
  inheritFrom?: string;
  walletTransfers?: boolean;
  staffRoles?: Record<string, number>;
  kind?: 'branch' | 'store';
  type?: 'both' | 'print' | 'retail';
  prices?: 'main' | 'own';
  sells?: 'all' | 'chosen' | 'inherit';
  customers?: 'shared' | 'own';
};
export type BranchStaff = { userId: string; name: string; role: string; rank: number; archived?: boolean };

/**
 * Business Settings → Branches: the business's branches (each with its own address and phone for
 * receipts) and which branches each staff member works in. Records are shared by the business; each
 * one belongs to the branch where it was made.
 */
export default function BranchesSettings({
  branches,
  access,
  staff,
  onBranches,
  onAccess,
  pricing,
  businessType,
  items,
  canSetAccess,
}: {
  /** Who works where: General Manager and Developer only. */
  canSetAccess: boolean;
  /** The business's older setting: branches without their own choice follow it. */
  pricing: 'shared' | 'perBranch';
  businessType: 'both' | 'print' | 'retail';
  /** Choosing the items a branch sells (General Manager and Developer, online). */
  items?: { services: Service[]; save: (branchId: string, ids: string[]) => Promise<void>; online: boolean };
  branches: Branch[];
  access: Record<string, string[]>;
  /** null while loading or where the staff list is not available. */
  staff: BranchStaff[] | null;
  onBranches: (next: Branch[]) => void;
  onAccess: (next: Record<string, string[]>) => void;
}) {
  const list: Branch[] = branchesOf({ branches });
  const [choosing, setChoosing] = useState<Branch | null>(null);
  const typeName = (t: string) => businessTypes.find(([v]) => v === t)?.[1] ?? t;
  const chosenCount = (id: string) =>
    items?.services.filter((s) => !s.archived && !s.private && s.soldAt?.includes(id)).length ?? 0;
  const active = list.filter((b) => !b.archived);
  const change = (id: string, patch: Partial<Branch>) =>
    onBranches(list.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const [roleUser, setRoleUser] = useState('');
  const eligible = (staff ?? []).filter((s) => !s.archived && s.rank >= 2 && s.rank <= 3);
  const person = eligible.find((s) => s.userId === roleUser);
  const memberAccess = (userId: string) => access[userId] ?? [MAIN];
  const setMember = (userId: string, next: string[]) => {
    const copy = { ...access };
    if (!next.length || (next.length === 1 && next[0] === MAIN)) delete copy[userId];
    else copy[userId] = next;
    onAccess(copy);
  };
  return (
    <>
      <p>
        Choose which customers and services each branch uses. Sales, jobs, payments, expenses, drawers and
        customer balances belong to the branch where they happen. Use Materials to transfer stock between
        stores and branches.
      </p>
      <div className="branch-list">
        {list.map((b, i) => (
          <div key={b.id} className={`branch-row${b.archived ? ' archived' : ''}`}>
            <div className="form-grid">
              <label>
                {i === 0 ? 'Main branch name' : b.kind === 'store' ? 'Store name' : 'Branch name'}
                <input
                  aria-label={`Branch ${i + 1} name`}
                  maxLength={80}
                  required
                  value={b.name}
                  onChange={(e) => change(b.id, { name: e.target.value })}
                />
              </label>
              {b.kind !== 'store' && (
                <>
                  <label>
                    Phone on this branch's receipts
                    <input
                      type="tel"
                      aria-label={`Branch ${i + 1} phone`}
                      maxLength={80}
                      placeholder="Business phone"
                      value={b.phone}
                      onChange={(e) => change(b.id, { phone: e.target.value })}
                    />
                  </label>
                  <label>
                    Address on this branch's receipts
                    <input
                      aria-label={`Branch ${i + 1} address`}
                      maxLength={300}
                      placeholder="Business address"
                      value={b.address}
                      onChange={(e) => change(b.id, { address: e.target.value })}
                    />
                  </label>
                </>
              )}
            </div>
            {b.kind !== 'store' && (
              <div className="form-grid">
                {canSetAccess &&
                  (b.inheritFrom || active.some((other) => other.id !== b.id && other.kind !== 'store')) && (
                    <label>
                      Inherit settings from
                      <SearchSelect
                        label={`Branch ${i + 1} settings source`}
                        value={b.inheritFrom ?? ''}
                        onChange={(value) =>
                          change(b.id, {
                            inheritFrom: value || undefined,
                            sells: !value && b.sells === 'inherit' ? 'chosen' : b.sells,
                          })
                        }
                        pinned={[{ value: '', label: 'Organisation defaults' }]}
                        options={active
                          .filter((other) => other.id !== b.id && other.kind !== 'store')
                          .map((other) => ({ value: other.id, label: other.name }))}
                      />
                      <small>
                        Follows profile, appearance, workflows and other settings, including security. Local
                        overrides stay in place. Stock and balances stay separate.
                      </small>
                    </label>
                  )}
                <label>
                  What it does
                  <select
                    aria-label={`Branch ${i + 1} type`}
                    value={b.type ?? ''}
                    onChange={(e) => change(b.id, { type: (e.target.value || undefined) as Branch['type'] })}
                  >
                    <option value="">Same as the business ({typeName(businessType)})</option>
                    {businessTypes.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {(list.length > 1 || b.sells) && (
                  <label>
                    Items it sells
                    <select
                      disabled={!canSetAccess && (i === 0 || b.sells === 'inherit')}
                      aria-label={`Branch ${i + 1} items`}
                      value={b.sells ?? 'all'}
                      onChange={(e) =>
                        change(b.id, { sells: e.target.value as 'all' | 'chosen' | 'inherit' })
                      }
                    >
                      <option value="all">Every item</option>
                      <option value="chosen">Only chosen items</option>
                      {b.inheritFrom && (canSetAccess || b.sells === 'inherit') && (
                        <option value="inherit">
                          Follow {list.find((other) => other.id === b.inheritFrom)?.name}’s items
                        </option>
                      )}
                    </select>
                    {b.sells === 'inherit' && (
                      <small>
                        Follows the source’s item list as it changes. Prices and stock stay separate. New
                        items here do not change the source’s selection.
                      </small>
                    )}
                  </label>
                )}
                {i > 0 && (
                  <>
                    <label>
                      Prices
                      <select
                        aria-label={`Branch ${i + 1} prices`}
                        value={b.prices ?? (pricing === 'perBranch' ? 'own' : 'main')}
                        onChange={(e) => change(b.id, { prices: e.target.value as 'main' | 'own' })}
                      >
                        <option value="main">Main branch prices</option>
                        <option value="own">Its own prices (Price here on the Services page)</option>
                      </select>
                    </label>
                    <label>
                      Customers
                      <select
                        aria-label={`Branch ${i + 1} customers`}
                        value={b.customers ?? 'shared'}
                        onChange={(e) => change(b.id, { customers: e.target.value as 'shared' | 'own' })}
                      >
                        <option value="shared">Shared with the other branches</option>
                        <option value="own">Its own customers only</option>
                      </select>
                    </label>
                  </>
                )}
              </div>
            )}
            {canSetAccess && list.length > 1 && b.kind !== 'store' && b.customers !== 'own' && (
              <div>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={!!b.walletTransfers}
                    onChange={(e) => change(b.id, { walletTransfers: e.target.checked })}
                  />
                  Allow customer credit transfers
                </label>
                <small>
                  Enable at both sales branches. General Managers and Developers can move credit online from
                  the customer’s account. Wallets stay separate until a transfer is confirmed.
                </small>
              </div>
            )}
            {b.kind !== 'store' && b.sells === 'chosen' && (
              <div className="material-actions">
                {items ? (
                  <button type="button" className="secondary" onClick={() => setChoosing(b)}>
                    <Icon name="services" /> Choose items ({chosenCount(b.id)})
                  </button>
                ) : (
                  <small className="muted">The General Manager chooses this branch's items.</small>
                )}
                <small className="muted">
                  {!chosenCount(b.id) && items && (
                    <strong>No items selected. Checkout will have no catalogue items here. </strong>
                  )}
                  Items are saved straight away; save the branch settings too so the branch starts using the
                  list.
                </small>
              </div>
            )}
            {b.kind === 'store' && (
              <small className="muted">
                A store keeps stock only: no sales happen there, so it does not count towards your branch
                limit.
              </small>
            )}
            {i > 0 && (
              <button
                type="button"
                className="secondary"
                onClick={() => change(b.id, { archived: !b.archived })}
              >
                <Icon name={b.archived ? 'restore' : 'archive'} />{' '}
                {b.archived ? 'Open again' : b.kind === 'store' ? 'Close store' : 'Close branch'}
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="material-actions">
        <button
          type="button"
          className="secondary"
          onClick={() =>
            onBranches([...list, { id: newBranchId(), name: '', address: '', phone: '', archived: false }])
          }
        >
          <Icon name="add" /> Add branch
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() =>
            onBranches([
              ...list,
              { id: newBranchId(), name: '', address: '', phone: '', archived: false, kind: 'store' },
            ])
          }
        >
          <Icon name="add" /> Add store
        </button>
      </div>
      {active.length > 1 && (
        <>
          <h3>Who works where</h3>
          <p className="muted">
            Staff work in the branches ticked here; anyone not set works in the main branch.{' '}
            <strong>Every branch</strong> lets someone see and work in all branches. The General Manager and
            Developer always can.{' '}
            {!canSetAccess && 'Only the General Manager or Developer can change who works where.'}
          </p>
          {staff === null ? (
            <p className="muted">The staff list loads when you are online.</p>
          ) : (
            <div className="table-wrap">
              <table aria-label="Branch access">
                <thead>
                  <tr>
                    <th>Staff</th>
                    <th>Every branch</th>
                    {active.map((b) => (
                      <th key={b.id}>{b.name || 'New branch'}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {staff
                    .filter((s) => !s.archived && s.rank < 4)
                    .map((s) => {
                      const mine = memberAccess(s.userId);
                      const all = mine.includes('*');
                      return (
                        <tr key={s.userId}>
                          <td>
                            {s.name}
                            <small>{s.role}</small>
                          </td>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`${s.name} works in every branch`}
                              checked={all}
                              disabled={!canSetAccess}
                              onChange={(e) => setMember(s.userId, e.target.checked ? ['*'] : [MAIN])}
                            />
                          </td>
                          {active.map((b) => (
                            <td key={b.id}>
                              <input
                                type="checkbox"
                                aria-label={`${s.name} works in ${b.name || 'the new branch'}`}
                                disabled={all || !canSetAccess}
                                checked={all || mine.includes(b.id)}
                                onChange={(e) =>
                                  setMember(
                                    s.userId,
                                    e.target.checked
                                      ? [...mine.filter((id) => id !== '*'), b.id]
                                      : mine.filter((id) => id !== b.id),
                                  )
                                }
                              />
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {canSetAccess && list.length > 1 && eligible.length > 0 && (
        <section className="editor">
          <h3>Role at each branch</h3>
          <p className="muted">
            Choose an Admin or Manager to limit their authority at an assigned branch. This affects discounts,
            approvals, corrections and staff management. Personal page restrictions still apply. At a lower
            rank, staff only see that branch’s reports.
          </p>
          <label>
            Staff member
            <SearchSelect
              label="Staff member for branch roles"
              value={roleUser}
              onChange={setRoleUser}
              pinned={[{ value: '', label: 'Choose staff member' }]}
              options={eligible.map((s) => ({ value: s.userId, label: s.name }))}
            />
          </label>
          {person && (
            <div className="form-grid">
              {active
                .filter((b) => memberAccess(person.userId).some((id) => id === '*' || id === b.id))
                .map((b) => (
                  <label key={b.id}>
                    {b.name}
                    <select
                      aria-label={person.name + ' role at ' + b.name}
                      value={
                        (b.staffRoles?.[person.userId] ?? 5) < person.rank
                          ? b.staffRoles?.[person.userId]
                          : ''
                      }
                      onChange={(e) => {
                        const staffRoles = { ...b.staffRoles };
                        if (e.target.value) staffRoles[person.userId] = Number(e.target.value);
                        else delete staffRoles[person.userId];
                        change(b.id, { staffRoles });
                      }}
                    >
                      <option value="">Business role ({person.rank === 3 ? 'Manager' : 'Admin'})</option>
                      {person.rank === 3 && <option value="2">Admin</option>}
                      <option value="1">Cashier</option>
                    </select>
                  </label>
                ))}
            </div>
          )}
          <small>Use Who works where to remove branch access. Offline devices pick up changes on sync.</small>
        </section>
      )}
      {choosing && items && (
        <BranchItemsDialog
          branchId={choosing.id}
          branchName={choosing.name}
          services={items.services}
          online={items.online}
          onSave={items.save}
          onClose={() => setChoosing(null)}
        />
      )}
    </>
  );
}
