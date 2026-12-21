import { customerInfo } from './customer-privacy.mjs';
import { useState } from 'react';
import { supabase } from './cloud';
import { money } from './domain.mjs';
import { currency } from './screen-money';
import { walletBalance } from './checkout.mjs';
import { allBranchesLedger } from './branches.mjs';
import type { Customer, Ledger } from './types';
import SearchSelect from './SearchSelect';
import CurrencyInput from './CurrencyInput';

export type WalletTools = { shopId: string; enabled: string[]; available: boolean; refresh: () => void };
type Movement = {
  id: string;
  source: string;
  destination: string;
  amount: number;
  createdAt: string;
  reference: string | null;
  settledAt: string | null;
};
type Review = { id: string; from: string; to: string; amount: number; expected: number };

export default function BranchWallet({
  tools,
  customer,
  branches,
}: {
  tools: WalletTools;
  customer: Customer;
  branches: { id: string; name: string; ledger: Ledger }[];
}) {
  const [rows, setRows] = useState<Movement[] | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [settling, setSettling] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [posted, setPosted] = useState(false);
  const options = branches
    .filter((b) => tools.enabled.includes(b.id))
    .map((b) => ({
      value: b.id,
      label: b.name,
      balance: walletBalance(allBranchesLedger(b.ledger), customer.id),
    }));
  const src = options.find((b) => b.value === from);
  const dst = options.find((b) => b.value === to);
  async function run(action: 'history' | 'transfer' | 'settle') {
    if (!supabase || !tools.available || busy) return;
    const client = supabase;
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const { data, error } = await client.rpc('branch_wallet', {
        p_shop: tools.shopId,
        p_customer: customer.id,
        p_action: name,
        ...args,
      });
      if (error) throw Error(error.message);
      return data;
    };
    setBusy(true);
    setMessage('');
    let saved = false;
    try {
      if (action === 'transfer' && review) {
        await call(action, {
          p_id: review.id,
          p_source: review.from,
          p_destination: review.to,
          p_amount: review.amount,
          p_expected: review.expected,
        });
        saved = true;
        setPosted(true);
        setReview(null);
        tools.refresh();
      } else if (action === 'settle') {
        await call(action, { p_id: settling, p_reference: reference.trim() });
        saved = true;
        setSettling('');
        setReference('');
      }
      setRows(await call('history'));
      if (saved)
        setMessage(
          action === 'transfer'
            ? 'Credit moved. Reopen this account after sync to make another transfer.'
            : 'Settlement recorded.',
        );
    } catch (e) {
      if (saved) setRows(null);
      setMessage(
        saved
          ? 'Saved. Reload the transfer history to see the change.'
          : e instanceof Error
            ? e.message
            : 'Check your connection and reload the history.',
      );
    } finally {
      setBusy(false);
    }
  }
  function prepare() {
    try {
      const value = money(amount);
      if (!src || !dst || from === to || value <= 0 || value > src.balance)
        throw Error('Choose two branches and an amount within the available credit.');
      setReview({ id: crypto.randomUUID(), from, to, expected: src.balance, amount: value });
      setMessage('');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Check the transfer.');
    }
  }
  const blocked = busy || !tools.available;
  return (
    <section className="editor" aria-label="Branch credit">
      {rows === null ? (
        <button type="button" className="secondary" disabled={blocked} onClick={() => void run('history')}>
          Branch credit and settlements
        </button>
      ) : (
        <>
          <h3>Branch credit and settlements</h3>
          {!customer.archived &&
            options.length > 1 &&
            !posted &&
            !settling &&
            (review ? (
              <div className="notice">
                <p>
                  Move {currency(review.amount)} of {customerInfo(customer.name)}’s credit from {src?.label}{' '}
                  to {dst?.label}? {src?.label} will owe {dst?.label} this amount. No cash changes hands.
                </p>
                <div className="material-actions">
                  <button
                    type="button"
                    disabled={blocked || !src || !dst || src.balance !== review.expected}
                    onClick={() => void run('transfer')}
                  >
                    Confirm transfer
                  </button>
                  <button type="button" className="secondary" disabled={busy} onClick={() => setReview(null)}>
                    Edit
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="form-grid">
                  <label>
                    From branch
                    <SearchSelect
                      label="From branch"
                      value={from}
                      disabled={blocked}
                      options={options}
                      onChange={(id) => {
                        setFrom(id);
                        if (id === to) setTo('');
                      }}
                    />
                  </label>
                  <label>
                    To branch
                    <SearchSelect
                      label="To branch"
                      value={to}
                      disabled={blocked}
                      options={options.filter((o) => o.value !== from)}
                      onChange={setTo}
                    />
                  </label>
                  <label>
                    Credit to move
                    <CurrencyInput value={amount} onValueChange={setAmount} disabled={blocked} />
                    {src && <small>Available {currency(src.balance)}</small>}
                  </label>
                </div>
                <button type="button" disabled={blocked || !src || !dst || !amount} onClick={prepare}>
                  Review transfer
                </button>
              </>
            ))}
          {rows.length === 0 && <p className="muted">No transfers for this customer yet.</p>}
          {rows.map((row) => (
            <div className="panel editor" key={row.id}>
              <strong>
                {row.source} → {row.destination} · {currency(row.amount)}
              </strong>
              <small>
                {new Date(row.createdAt).toLocaleString('en-NG')} · {row.id.slice(0, 8)}
              </small>
              {row.settledAt ? (
                <p>
                  Settled {new Date(row.settledAt).toLocaleDateString('en-NG')} · {row.reference}
                </p>
              ) : (
                <>
                  <p>
                    {row.source} owes {row.destination} {currency(row.amount)}.
                  </p>
                  {settling === row.id ? (
                    <>
                      <label>
                        Settlement reference
                        <input
                          value={reference}
                          maxLength={120}
                          onChange={(e) => setReference(e.target.value)}
                          disabled={blocked}
                        />
                      </label>
                      <small>
                        Record the full amount only after payment. This records a reference and leaves cash
                        and bank accounts unchanged.
                      </small>
                      <div className="material-actions">
                        <button
                          type="button"
                          disabled={blocked || reference.trim().length < 3}
                          onClick={() => void run('settle')}
                        >
                          Confirm settlement
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => setSettling('')}
                        >
                          Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="secondary"
                      disabled={blocked || !!review || !!settling}
                      onClick={() => {
                        setReference('');
                        setSettling(row.id);
                      }}
                    >
                      Record settlement
                    </button>
                  )}
                </>
              )}
            </div>
          ))}
        </>
      )}
      {!tools.available && <p>Connect and finish syncing before managing credit.</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
