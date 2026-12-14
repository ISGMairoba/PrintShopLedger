import Icon from './Icon';
import ToolbarActions from './ToolbarActions';
import { useId, useState } from 'react';
import Modal from './Modal';
import DialogActions from './DialogActions';
import { useFeedbackMessage } from './Feedback';
import { applyWaste } from './sale-adjustments.mjs';
import type { Ledger, SupervisedEvent } from './types';
import { useWords } from './Words';
import { renameActive as wt } from './Words';
import SearchSelect from './SearchSelect';
export default function MaterialWastePage({
  ledger,
  ready,
  busy,
  canSave,
  actor,
  onSave,
}: {
  ledger: Ledger;
  ready: boolean;
  busy: boolean;
  canSave: boolean;
  actor: { id: string; label: string };
  onSave: (event: SupervisedEvent) => Promise<void>;
}) {
  const { w } = useWords();
  const wasteFormId = useId();
  const [submitted, setSubmitted] = useState<SupervisedEvent | null>(null);
  const [query, setQuery] = useState(''),
    [id, setId] = useState<string | null>(null),
    [material, setMaterial] = useState(''),
    [quantity, setQuantity] = useState(''),
    [category, setCategory] = useState('Waste'),
    [jobId, setJobId] = useState(''),
    [reason, setReason] = useState(''),
    [error, setError] = useFeedbackMessage('error');
  const eligibleJobs = ledger.jobs.filter(
    (j) =>
      ledger.materials.some((m) => m.id === j.materialId && !m.archived) &&
      (!material || j.materialId === material),
  );
  const mat = ledger.materials.find((m) => m.id === material),
    records = [...ledger.materialWaste]
      .reverse()
      .filter((r) =>
        [r.materialName, r.reason, r.changedByLabel, r.category, r.jobId]
          .join(' ')
          .toLowerCase()
          .includes(query.toLowerCase()),
      );
  return (
    <section className="panel supervisor-page">
      <div className="toolbar">
        <h2>{w('Material waste, damage and reprints')}</h2>
        <ToolbarActions>
          <button
            disabled={!ready || busy || !canSave}
            onClick={() => {
              setSubmitted(null);
              setId(crypto.randomUUID());
              setMaterial('');
              setQuantity('');
              setCategory('Waste');
              setJobId('');
              setReason('');
              setError('');
            }}
          >
            <Icon name="waste" /> {w('Record material waste')}
          </button>
        </ToolbarActions>
      </div>
      <p>
        {wt(
          'Record extra material use only. Material already deducted for the original sale must not be deducted again.',
        )}
      </p>
      <p className="muted">
        Admin, Manager or Developer approval requires a connected, fully synced workspace.
      </p>
      <input
        aria-label={wt('Search material waste')}
        placeholder={w('Search material, reason, job or approver')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!ready ? (
        <p>{wt('Loading material waste…')}</p>
      ) : (
        records.map((r) => (
          <article className="history" key={r.id}>
            <div>
              <strong>
                {r.materialName} · {r.category}
              </strong>
              <p>{r.reason}</p>
              <small>
                {r.changedByLabel} · {new Date(r.changedAt).toLocaleString()}
                {r.jobId && w(` · Job ${r.jobId.slice(0, 8).toUpperCase()}`)}
              </small>
              <small>
                Stock: {r.beforeAvailable} → {r.afterAvailable} {r.measurementUnit}
              </small>
            </div>
            <strong>
              {r.quantity} {r.measurementUnit}
            </strong>
          </article>
        ))
      )}
      {ready && !records.length && (
        <div className="empty">
          <h2>No waste records</h2>
          <p>Nothing matches yet. Record waste, damage or reprints with the button above.</p>
        </div>
      )}
      {id && (
        <Modal
          title={wt('Record material waste')}
          busy={busy}
          onClose={() => setId(null)}
          footer={
            <DialogActions form={wasteFormId} busy={busy} onCancel={() => setId(null)}>
              {submitted ? 'Retry same waste entry' : 'Approve and save waste'}
            </DialogActions>
          }
        >
          {error && (
            <p role="alert" className="notice">
              {error}
            </p>
          )}
          <form
            id={wasteFormId}
            className="supervisor-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              setError('');
              try {
                const event: SupervisedEvent = submitted ?? {
                  id,
                  kind: 'material.wasted',
                  data: {
                    materialId: material,
                    baseVersion: mat?.version ?? 0,
                    quantity: Number(quantity),
                    category,
                    ...(jobId ? { jobId } : {}),
                    reason,
                    modifiedBy: actor.id,
                    modifiedByLabel: actor.label,
                    modifiedAt: new Date().toISOString(),
                  },
                };
                applyWaste(ledger, event);
                setSubmitted(event);
                await onSave(event);
                setId(null);
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : String(cause));
              }
            }}
          >
            <fieldset disabled={busy || !!submitted}>
              <label>
                {wt('Material')}
                <SearchSelect
                  label={wt('Material')}
                  value={material}
                  required
                  placeholder={wt('Choose a material')}
                  options={ledger.materials
                    .filter((m) => !m.archived)
                    .map((m) => ({ value: m.id, label: `${m.name} (${m.measurementUnit})` }))}
                  onChange={(next) => {
                    setMaterial(next);
                    if (jobId && ledger.jobs.find((j) => j.id === jobId)?.materialId !== next) setJobId('');
                  }}
                />
              </label>
              <label>
                Type
                <select aria-label="Type" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option>Waste</option>
                  <option>Damage</option>
                  <option>Reprint</option>
                </select>
              </label>
              <label>
                Additional quantity used {mat && `(${mat.measurementUnit})`}
                <input
                  type="number"
                  min="0.001"
                  step="0.001"
                  max="1000000000000"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  required
                />
                <small className="muted">
                  {w('Enter extra material used. The original job usage has already been deducted.')}
                </small>
              </label>
              <label>
                {w('Related job (optional)')}
                <select
                  value={jobId}
                  onChange={(e) => {
                    setJobId(e.target.value);
                    const job = ledger.jobs.find((j) => j.id === e.target.value);
                    if (job?.materialId) setMaterial(job.materialId);
                  }}
                >
                  <option value="">{w('No linked job')}</option>
                  {eligibleJobs.map((j) => (
                    <option value={j.id} key={j.id}>
                      {j.description} · {j.id.slice(0, 8).toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Reason
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  required
                  maxLength={500}
                />
              </label>
              {mat && quantity && (
                <p
                  className={
                    mat.available - Number(quantity) < 0 ? 'notice notice-warning' : 'checkout-summary'
                  }
                  role="status"
                >
                  Stock after saving: {Math.round((mat.available - Number(quantity)) * 1000) / 1000}{' '}
                  {mat.measurementUnit}
                  {mat.available - Number(quantity) < 0 ? ' · Stock will be below zero.' : ''}
                </p>
              )}
            </fieldset>
            {submitted && (
              <p className="muted">
                This request is fixed for a safe retry. If the stock changed, close this dialog, sync and
                reopen it.
              </p>
            )}
          </form>
        </Modal>
      )}
    </section>
  );
}
