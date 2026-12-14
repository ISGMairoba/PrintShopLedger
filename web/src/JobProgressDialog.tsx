import { useFeedbackMessage } from './Feedback';
import { jobWorkflow } from './business-options.mjs';
import { useId, useState } from 'react';
import Modal from './Modal';
import DialogActions from './DialogActions';
import type { Job, Ledger } from './types';
import MaterialCheckFields, { checkDraftFor, checkUsagesFrom, type CheckDraft } from './MaterialCheckFields';
import { materialConfirmDue } from './material-choice.mjs';
import type { ProgressMode } from './JobActions';
import { useWords } from './Words';
import { useTeam } from './TeamContext';
import { assignedTo, assignedVendor, stagesFinished } from './team.mjs';
import DoneByFields, { draftWork, vendorPayee, workDraft, type WorkDraft } from './DoneByFields';
import { usePaidFromOptions } from './paid-from';
export default function JobProgressDialog({
  ledger,
  job,
  mode,
  busy,
  confirms,
  onClose,
  onSave,
}: {
  ledger: Ledger;
  job: Job;
  mode: ProgressMode;
  busy: boolean;
  /** Whether this person's materials check applies at once (else it goes for approval). */
  confirms: boolean;
  onClose: () => void;
  /** usages: the materials used, when this move passes the job's confirmation stage. */
  onSave: (
    target: string,
    usages: { line: string; materialId: string; quantity: number }[] | null,
    /**
     * Team work: the "Done by" step's work record (team.mjs workEvents), when asked; recorded stage
     * by stage, { byStage: { stage: work } }.
     */
    work?: Record<string, any> | null,
  ) => Promise<void>;
}) {
  const formId = useId();
  const { w, stage } = useWords();
  const stageName = stage;
  const jobStatuses = jobWorkflow(job);
  const index = jobStatuses.indexOf(job.productionStatus ?? 'Added');
  const [target, setTarget] = useState(mode === 'complete' ? 'Completed' : jobStatuses[index + 1]),
    [error, setError] = useFeedbackMessage('error');
  const path = jobStatuses.slice(index + 1, jobStatuses.indexOf(target) + 1);
  const confirming = materialConfirmDue(job, target);
  const [draft, setDraft] = useState<CheckDraft>(() => checkDraftFor(ledger, job));
  // Team work: who did the stages this move finishes.
  const team = useTeam();
  const finishing = stagesFinished(job, target).filter((s: string) => s !== 'Added');
  const askDoneBy = !!team && team.settings.askDoneBy && finishing.length > 0;
  const paidFrom = usePaidFromOptions(team?.ledger.moneyAccounts ?? []);
  // Who is assigned to a stage, and its outside vendor, to start "Done by" with.
  const draftFor = (s?: string) =>
    workDraft(
      team
        ? assignedTo(team.ledger, job, s).filter(
            (id: string) => team.settings.othersRank <= team.actor.level || id === team.actor.id,
          )
        : [],
      team ? assignedVendor(team.ledger, job, s) : null,
    );
  const [done, setDone] = useState<WorkDraft>(() => draftFor());
  // A move over several stages: the same Done by for all, or each stage separately (owner, 28 Nov).
  const [separate, setSeparate] = useState(false);
  const [byStage, setByStage] = useState<Record<string, WorkDraft>>({});
  const stageDraft = (s: string) => byStage[s] ?? draftFor(s);
  return (
    <Modal
      title={mode === 'set' ? w('Set job stage') : w(`Move job to ${stage(target)}?`)}
      busy={busy}
      onClose={onClose}
      footer={
        <DialogActions form={formId} busy={busy} disabled={!path.length} onCancel={onClose}>
          {mode === 'next' ? 'Confirm next action' : mode === 'complete' ? 'Mark as Complete' : 'Set action'}
        </DialogActions>
      }
    >
      <strong>{job.service}</strong>
      <p>{job.description}</p>
      <p>Current stage: {stage(job.productionStatus ?? 'Added')}</p>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      <form
        id={formId}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setError('');
          try {
            let work: Record<string, any> | null = null;
            if (askDoneBy && team) {
              const checkedWork = (draft: WorkDraft, label: string) => {
                const checked = draftWork(draft, job, job.createdAt, team.settings.doneAtDays);
                if (checked.problem) throw Error(label ? `${label}: ${checked.problem}` : checked.problem);
                const one = checked.work ?? null;
                // An outside vendor's cost: an expense for this job (paid now, or owed to the vendor).
                return one?.vendor && one.vendor.cost > 0 && team.canExpense
                  ? {
                      ...one,
                      vendorExpense: {
                        payeeId: vendorPayee(team.ledger, one.vendor.name)?.id ?? null,
                        paidFrom: paidFrom.find((o) => o.key === draft.vendorPaidFrom) ?? null,
                      },
                    }
                  : one;
              };
              work =
                separate && finishing.length > 1
                  ? {
                      byStage: Object.fromEntries(
                        finishing.map((s: string) => [s, checkedWork(stageDraft(s), stage(s))]),
                      ),
                    }
                  : checkedWork(done, '');
            }
            await onSave(target, confirming ? checkUsagesFrom(draft) : null, work);
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
          }
        }}
      >
        {mode === 'set' && (
          <label>
            Desired stage
            <select value={target} disabled={busy} onChange={(e) => setTarget(e.target.value)}>
              {jobStatuses.slice(index + 1).map((stage) => (
                <option key={stage} value={stage}>
                  {stageName(stage)}
                </option>
              ))}
            </select>
          </label>
        )}
        {confirming && (
          <MaterialCheckFields
            ledger={ledger}
            job={job}
            value={draft}
            onChange={setDraft}
            confirms={confirms}
          />
        )}
        {askDoneBy && finishing.length > 1 && (
          <fieldset className="choice-row">
            <legend>This finishes {finishing.length} stages</legend>
            <label className="check-label">
              <input
                type="radio"
                name="done-by-mode"
                checked={!separate}
                onChange={() => setSeparate(false)}
              />
              Same Done by for all of them
            </label>
            <label className="check-label">
              <input type="radio" name="done-by-mode" checked={separate} onChange={() => setSeparate(true)} />
              Each stage separately (different people or vendors)
            </label>
          </fieldset>
        )}
        {askDoneBy &&
          (separate && finishing.length > 1 ? (
            finishing.map((s: string) => (
              <DoneByFields
                key={s}
                job={job}
                stage={stage(s)}
                value={stageDraft(s)}
                onChange={(next) => setByStage((all) => ({ ...all, [s]: next }))}
                expense={!!team?.canExpense}
              />
            ))
          ) : (
            <DoneByFields
              job={job}
              stage={finishing.map(stage).join(', ')}
              value={done}
              onChange={setDone}
              expense={!!team?.canExpense}
            />
          ))}
        <p>Proceed in order: {path.map(stage).join(' → ')}</p>
        <p className="muted">
          Each stage is recorded separately.{' '}
          {target === 'Collected'
            ? 'This action also records collection.'
            : w('Completion does not mark the job as collected.')}
        </p>
      </form>
    </Modal>
  );
}
