import { useMemo, useState } from 'react';
import Icon from './Icon';
import Modal from './Modal';
import { useTeam } from './TeamContext';
import { useWords } from './Words';
import { draftWork, workDraft } from './DoneByFields';
import { jobRef, pendingJob } from './job-sheet.mjs';
import { SHEET_DAYS, jobByNumber, sheetEntryEvents, sheetEntryRows } from './sheet-entry.mjs';
import { stageWorkEvents, teamPeople } from './team.mjs';
import type { Job, Ledger, LedgerEvent, TeamPerson } from './types';

type Entry = { started: string; finished: string; personIds: string[] };
/** A datetime-local value for now, in this device's time. */
const localNow = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/**
 * Enter from sheet (plans/job-sheets.md, step 3): type the job number from a printed list, then
 * when each stage finished and who did it, as written. The job moves on at those times, marked with
 * the list's number; the next job can follow straight away.
 */
export default function SheetEntryDialog({
  ledger,
  actor,
  onSave,
  onClose,
}: {
  ledger: Ledger;
  actor: { id: string; label: string };
  onSave: (events: LedgerEvent[]) => Promise<void>;
  onClose: () => void;
}) {
  const { w, stage: stageName } = useWords();
  const team = useTeam();
  const [sheet, setSheet] = useState('');
  const [number, setNumber] = useState('');
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useMemo(() => ledger.jobs.filter(pendingJob), [ledger.jobs]);
  const job = jobByNumber(pending, number) as Job | null;
  const { rows, notStarted } = job ? sheetEntryRows(ledger, job) : { rows: [], notStarted: false };
  const people = team?.on ? (teamPeople(team.ledger) as TeamPerson[]).filter((p) => !p.archived) : [];
  const entry = (s: string, assigned: string[]): Entry =>
    entries[s] ?? { started: '', finished: '', personIds: assigned };
  const set = (s: string, assigned: string[], patch: Partial<Entry>) =>
    setEntries((all) => ({ ...all, [s]: { ...entry(s, assigned), ...patch } }));
  const save = async () => {
    setError('');
    setDone('');
    if (!job) return setError(w('Type the job number as printed on the list (for example #3222F0C8).'));
    try {
      const filled = rows.map((r) => ({ stage: r.stage, ...entry(r.stage, r.assigned) }));
      const { events, work, last } = sheetEntryEvents(job, filled, { actor, sheet });
      // Who did each stage, at the time written (Team work).
      const teamEvents: LedgerEvent[] = [];
      if (team?.on)
        for (const item of work.filter((x) => x.personIds.length)) {
          const checked = draftWork(
            { ...workDraft(item.personIds), doneAt: item.doneAt },
            job,
            job.createdAt,
            team.settings.doneAtDays,
          );
          if (checked.problem) throw Error(`${stageName(item.stage)}: ${checked.problem}`);
          teamEvents.push(...(stageWorkEvents(job, [item.stage], checked.work, team.actor) as LedgerEvent[]));
        }
      setBusy(true);
      await onSave([...events, ...teamEvents] as LedgerEvent[]);
      setDone(`${jobRef(job)} is now at ${stageName(last)}. Type the next job number.`);
      setNumber('');
      setEntries({});
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={w('Enter from sheet')}
      wide
      busy={busy}
      onClose={onClose}
      footer={
        <div className="dialog-action-buttons">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>
            <Icon name="close" /> Close
          </button>
          <button type="button" disabled={busy || !job} onClick={() => void save()}>
            <Icon name="save" /> Save this job
          </button>
        </div>
      }
    >
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="success" role="status">
          {done}
        </p>
      )}
      <p className="muted">
        {w(
          `Copy what was written on a printed job list: when each stage finished and who did it, up to ${SHEET_DAYS} days back. The job moves on at those times, marked as entered from the sheet.`,
        )}
      </p>
      <div className="form-grid">
        <label>
          List number (optional)
          <input
            aria-label="List number"
            placeholder="JS-… at the bottom of the list"
            maxLength={40}
            value={sheet}
            onChange={(e) => setSheet(e.target.value)}
          />
        </label>
        <label>
          {w('Job number')}
          <input
            aria-label="Job number"
            list="sheet-jobs"
            placeholder="#3222F0C8"
            value={number}
            onChange={(e) => {
              setNumber(e.target.value);
              setEntries({});
            }}
          />
          <datalist id="sheet-jobs">
            {pending.map((j) => (
              <option key={j.id} value={jobRef(j)}>
                {`${j.description || j.service} × ${j.quantity ?? 1}`}
              </option>
            ))}
          </datalist>
        </label>
      </div>
      {number.trim().length >= 6 && !job && (
        <p className="notice notice-warning" role="status">
          {w('No pending job has that number. Check it on the list.')}
        </p>
      )}
      {job && (
        <>
          <p>
            <strong>{jobRef(job)}</strong> {job.description || job.service} × {job.quantity ?? 1} ·{' '}
            {w('now at')} {stageName(job.productionStatus ?? 'Added')}
            {job.hold ? ` (on hold: ${job.hold.reason})` : ''}
          </p>
          {!rows.length && <p className="muted">{w('This job has no stages left to enter.')}</p>}
          {rows.map((r, i) => {
            const e = entry(r.stage, r.assigned);
            return (
              <fieldset key={r.stage} className="sheet-entry-row">
                <legend>{stageName(r.stage)}</legend>
                <div className="form-grid">
                  {i === 0 && notStarted && (
                    <label>
                      Started
                      <input
                        aria-label={`${stageName(r.stage)} started`}
                        type="datetime-local"
                        max={localNow()}
                        value={e.started}
                        onChange={(ev) => set(r.stage, r.assigned, { started: ev.target.value })}
                      />
                    </label>
                  )}
                  <label>
                    Finished
                    <input
                      aria-label={`${stageName(r.stage)} finished`}
                      type="datetime-local"
                      max={localNow()}
                      value={e.finished}
                      onChange={(ev) => set(r.stage, r.assigned, { finished: ev.target.value })}
                    />
                  </label>
                </div>
                {people.length > 0 && (
                  <div className="choice-row" role="group" aria-label={`${stageName(r.stage)} done by`}>
                    <span className="muted">Done by:</span>
                    {people.map((p) => (
                      <label key={p.id} className="check-label">
                        <input
                          type="checkbox"
                          aria-label={`${stageName(r.stage)} done by ${p.name}`}
                          checked={e.personIds.includes(p.id)}
                          onChange={(ev) =>
                            set(r.stage, r.assigned, {
                              personIds: ev.target.checked
                                ? [...e.personIds, p.id]
                                : e.personIds.filter((x) => x !== p.id),
                            })
                          }
                        />
                        {p.name}
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
            );
          })}
          {rows.length > 0 && (
            <p className="muted">
              Fill in the stages that finished, in order; leave the rest empty. A stage that needs its
              materials confirmed is done on the job first.
            </p>
          )}
        </>
      )}
    </Modal>
  );
}
