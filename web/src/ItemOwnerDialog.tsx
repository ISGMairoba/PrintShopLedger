import { useMemo, useState } from 'react';
import DialogActions from './DialogActions';
import Modal from './Modal';
import { MAIN, branchOf, branchesOf, ownerChange } from './branches.mjs';
import type { Branding } from './useBusinessBranding';
import type { Service } from './types';

export type OwnerSave = (change: {
  service: Service;
  branch: string | null;
  reason: string;
  soldAt: string[];
}) => Promise<void>;

/**
 * Services → Owner (General Manager and Developer): who owns an item and where it is sold, with what
 * the change does before it is saved. Every branch that sells it keeps selling it unless unticked.
 */
export default function ItemOwnerDialog({
  service,
  settings,
  busy,
  onSave,
  onClose,
}: {
  service: Service;
  settings: Branding;
  busy: boolean;
  onSave: OwnerSave;
  onClose: () => void;
}) {
  const current = service.ownerBranch ?? '';
  const [owner, setOwner] = useState(current);
  // The branches ticked by hand; undefined = keep those that sell it now.
  const [picks, setPicks] = useState<string[]>();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const name = (id: string | null) =>
    id ? (branchOf(settings, id)?.name ?? 'another branch') : 'the business';
  const names = (ids: string[]) => ids.map(name).join(', ');
  const change = useMemo(
    () => ownerChange(settings, service, owner || null, picks),
    [settings, service, owner, picks],
  );
  const owners = branchesOf(settings).filter((b) => b.kind !== 'store' && !b.archived && b.id !== MAIN);
  const pick = (id: string) => {
    setOwner(id);
    setPicks(undefined);
  };
  const newOwner = owner !== current;
  // An owned item's branches can also be changed on their own.
  const changed = newOwner || change.starts.length > 0 || change.stops.length > 0;
  return (
    <Modal
      title={`Who owns ${service.description}?`}
      busy={busy || saving}
      onClose={onClose}
      footer={
        <DialogActions
          form="item-owner"
          busy={busy || saving}
          disabled={!changed || reason.trim().length < 3}
          onCancel={onClose}
        >
          Save
        </DialogActions>
      }
    >
      <form
        id="item-owner"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          setError('');
          try {
            await onSave({ service, branch: owner || null, reason: reason.trim(), soldAt: change.picks });
            onClose();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
          } finally {
            setSaving(false);
          }
        }}
      >
        <p>The owner decides who may change the item. Where it is sold is set separately below.</p>
        {error && (
          <p role="alert" className="notice">
            {error}
          </p>
        )}
        <fieldset>
          <legend>Owner</legend>
          <label className="check-label">
            <input type="radio" name="owner" checked={owner === ''} onChange={() => pick('')} />
            Shared by the business
          </label>
          {owners.map((b) => (
            <label key={b.id} className="check-label">
              <input type="radio" name="owner" checked={owner === b.id} onChange={() => pick(b.id)} />
              {b.name}'s own item
            </label>
          ))}
        </fieldset>
        {(newOwner || !!current) && (
          <>
            <fieldset>
              <legend>Sold at</legend>
              {change.choices.map((c) => (
                <label key={c.id} className="check-label">
                  <input
                    type="checkbox"
                    checked={c.on}
                    disabled={!!c.fixed}
                    onChange={(e) =>
                      setPicks(
                        e.target.checked ? [...change.picks, c.id] : change.picks.filter((x) => x !== c.id),
                      )
                    }
                  />
                  {c.name}
                  {c.fixed === 'owner' && ' (the owner)'}
                  {c.fixed === 'all' && ' (sells every shared item)'}
                  {c.fixed === 'follows' && ` (same items as ${name(c.from)})`}
                </label>
              ))}
            </fieldset>
            <div className="notice" role="status">
              <strong>What changes</strong>
              <ul>
                {newOwner && (
                  <li>
                    Below General Manager, only staff at {owner ? name(owner) : 'the main branch'} can change
                    it. Staff at {current ? name(current) : 'the main branch'} no longer can.
                  </li>
                )}
                {change.stops.length > 0 && (
                  <li>
                    <strong>Stops selling at {names(change.stops)}.</strong> A sale of it made there while
                    offline and not yet sent will be held for review.
                  </li>
                )}
                {change.starts.length > 0 && <li>Starts selling at {names(change.starts)}.</li>}
                {!change.stops.length && !change.starts.length && (
                  <li>It stays on sale at {names(change.after) || 'no branch'}.</li>
                )}
                <li>Branch prices and stock stay as they are.</li>
              </ul>
            </div>
          </>
        )}
        <label>
          Reason
          <input
            value={reason}
            maxLength={300}
            required
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. only Zoo Road makes these"
          />
        </label>
      </form>
    </Modal>
  );
}
