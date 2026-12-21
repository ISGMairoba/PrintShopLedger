import ListedCombobox from './ListedCombobox';
import { useState } from 'react';
import Icon from './Icon';
import Modal from './Modal';
import { jobWorkflow } from './business-options.mjs';
import { useTeam } from './TeamContext';
import { assignEvent, assignmentOf, jobAssignees, personName, teamPeople } from './team.mjs';
import type { AssignedVendor, Job, TeamEvent, TeamPerson } from './types';
import { currency } from './screen-money';
import { useWords } from './Words';

const finished = (job: Job) =>
  ['Completed', 'Collected', 'Cancelled'].includes(job.productionStatus ?? 'Added');
/** The stages work can be assigned to (not Added, Completed, Collected or Cancelled). */
const workStages = (job: Job) =>
  jobWorkflow(job).filter((s: string) => !['Added', 'Completed', 'Collected', 'Cancelled'].includes(s));

/** Who is assigned to a job, as chips, with Assign for those who may (Team work on). */
export function TeamChips({ job }: { job: Job }) {
  const team = useTeam();
  const { stage } = useWords();
  const [open, setOpen] = useState(false);
  if (!team) return null;
  const ids = jobAssignees(team.ledger, job.id);
  const canAssign = team.actor.level >= team.settings.assignRank && !finished(job);
  const outsourced = (team.ledger.jobAssignments ?? []).some((a) => a.jobId === job.id && a.vendor);
  if (!ids.length && !outsourced && !canAssign) return null;
  const rows = (team.ledger.jobAssignments ?? []).filter(
    (a) => a.jobId === job.id && (a.personIds.length || a.vendor),
  );
  return (
    <span className="team-chips">
      {rows.map((a) => (
        <span
          key={a.id}
          className="badge"
          title={a.stage ? `Assigned for ${stage(a.stage)}` : 'Assigned to the job'}
        >
          {a.stage ? `${stage(a.stage)}: ` : ''}
          {[
            ...a.personIds.map((id) => personName(team.ledger, id)),
            ...(a.vendor ? [`outsourced to ${vendorWords(a.vendor)}`] : []),
          ].join(', ')}
        </span>
      ))}
      {canAssign && (
        <button
          type="button"
          className="text-button"
          disabled={team.busy}
          data-opens-dialog
          onClick={() => setOpen(true)}
        >
          <Icon name="users" /> {ids.length || outsourced ? 'Change' : 'Assign'}
        </button>
      )}
      {open && <AssignDialog jobs={[job]} onClose={() => setOpen(false)} />}
    </span>
  );
}

/** Assign the selected jobs (a selection's action). */
export function AssignButton({ jobs }: { jobs: Job[] }) {
  const team = useTeam();
  const [open, setOpen] = useState(false);
  if (!team || team.actor.level < team.settings.assignRank) return null;
  const open_ = jobs.filter((j) => !finished(j));
  return (
    <>
      <button
        className="secondary"
        disabled={team.busy || !open_.length}
        data-opens-dialog
        onClick={() => setOpen(true)}
      >
        <Icon name="users" /> Assign
      </button>
      {open && <AssignDialog jobs={open_} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Who is chosen in a draft (checkout): '' = the whole job, or a stage, with the people's ids. */
export type AssignDraft = Record<string, string[]>;
/** Outside vendors chosen in a draft, by stage ('' the whole job). */
export type AssignVendors = Record<string, AssignedVendor>;
/** A draft as saved on a cart line (older carts kept a list for the whole job). */
export const assignDraft = (value?: AssignDraft | string[]): AssignDraft =>
  Array.isArray(value) ? { '': value } : (value ?? {});
const cleanDraft = (draft: AssignDraft) =>
  Object.fromEntries(Object.entries(draft).filter(([, ids]) => ids.length)) as AssignDraft;
const vendorWords = (v: AssignedVendor) =>
  `${v.name}${v.share ? ` (${v.share}%)` : ''}${v.cost ? ` · about ${currency(v.cost)}` : ''}`;

/**
 * Assign to, before the job exists (checkout): one line saying who, and a button opening the
 * Assign dialog. The choice is assigned when the sale is saved.
 */
export function AssignDraftButton({
  stages,
  value,
  vendors = {},
  onChange,
}: {
  stages: string[];
  value: AssignDraft;
  vendors?: AssignVendors;
  onChange: (next: AssignDraft, vendors: AssignVendors) => void;
}) {
  const team = useTeam();
  const { stage: stageName } = useWords();
  const [open, setOpen] = useState(false);
  if (!team) return null;
  const work = stages.filter((s) => !['Added', 'Completed', 'Collected', 'Cancelled'].includes(s));
  const keys = [...new Set([...Object.keys(cleanDraft(value)), ...Object.keys(vendors)])].filter(
    (s) => s === '' || work.includes(s),
  );
  const names = (s: string) =>
    [
      ...(value[s] ?? []).map((id) => personName(team.ledger, id)),
      ...(vendors[s] ? [`outsourced to ${vendorWords(vendors[s])}`] : []),
    ].join(', ');
  return (
    <div className="assign-draft">
      <span>
        <strong>Assign to:</strong>{' '}
        {keys.length ? (
          keys.map((s) => (s ? `${stageName(s)}: ${names(s)}` : names(s))).join(' · ')
        ) : (
          <span className="muted">no one yet (optional)</span>
        )}
      </span>{' '}
      <button type="button" className="text-button" data-opens-dialog onClick={() => setOpen(true)}>
        <Icon name="users" /> {keys.length ? 'Change' : 'Assign to'}
      </button>
      {open && (
        <AssignDialog
          jobs={[]}
          draft={{
            stages: work,
            value,
            vendors,
            onApply: (next, nextVendors) => onChange(cleanDraft(next), nextVendors),
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

/** The vendor fields as typed. */
type VendorDraft = { on: boolean; name: string; part: string; cost: string };
const vendorDraft = (v?: AssignedVendor | null): VendorDraft => ({
  on: !!v,
  name: v?.name ?? '',
  part: v?.share ? String(v.share) : '',
  cost: v?.cost !== undefined ? String(v.cost / 100) : '',
});
const sameVendor = (a: VendorDraft, b: VendorDraft) =>
  a.on === b.on && (!a.on || (a.name.trim() === b.name.trim() && a.part === b.part && a.cost === b.cost));

/**
 * Assign one or many jobs, or stages of them, to Team people or an outside vendor. With draft
 * (checkout), the choice is handed back instead of saved.
 */
export function AssignDialog({
  jobs,
  draft,
  onClose,
}: {
  jobs: Job[];
  draft?: {
    stages: string[];
    value: AssignDraft;
    vendors?: AssignVendors;
    onApply: (next: AssignDraft, vendors: AssignVendors) => void;
  };
  onClose: () => void;
}) {
  const team = useTeam();
  const { stage: stageName, w } = useWords();
  // Stages every chosen job has.
  const stages = draft
    ? draft.stages
    : jobs.length
      ? workStages(jobs[0]).filter((s: string) => jobs.every((j) => workStages(j).includes(s)))
      : [];
  const [stage, setStage] = useState('');
  const one = jobs.length === 1 && team ? jobs[0] : null;
  const current = (s: string) =>
    draft
      ? (draft.value[s] ?? [])
      : one && team
        ? (assignmentOf(team.ledger, one.id, s)?.personIds ?? [])
        : [];
  const currentVendor = (s: string) =>
    vendorDraft(
      draft ? draft.vendors?.[s] : one && team ? assignmentOf(team.ledger, one.id, s)?.vendor : null,
    );
  // Each stage changed in this dialog, with who is chosen for it.
  const [picks, setPicks] = useState<AssignDraft>(() => ({ '': current('') }));
  const [vendorPicks, setVendorPicks] = useState<Record<string, VendorDraft>>({});
  const ids = picks[stage] ?? current(stage);
  const vendor = vendorPicks[stage] ?? currentVendor(stage);
  const setIds = (next: string[]) => setPicks((p) => ({ ...p, [stage]: next }));
  const setVendor = (patch: Partial<VendorDraft>) =>
    setVendorPicks((p) => ({ ...p, [stage]: { ...vendor, ...patch } }));
  const [error, setError] = useState('');
  if (!team) return null;
  const people = (teamPeople(team.ledger) as TeamPerson[]).filter((p) => !p.archived);
  const payees = (team.ledger.payees ?? []).filter((p) => !p.archived);
  const touched = [...new Set([...Object.keys(picks), ...Object.keys(vendorPicks)])];
  const peopleOf = (s: string) => picks[s] ?? current(s);
  const vendorOf = (s: string) => vendorPicks[s] ?? currentVendor(s);
  /** The vendor to save for a stage, or null; a problem with what was typed throws. */
  const savedVendor = (s: string): AssignedVendor | null => {
    const v = vendorOf(s);
    if (!v.on) return null;
    const label = s ? stageName(s) : w('The whole job');
    if (!v.name.trim()) throw Error(`${label}: enter the outside vendor's name.`);
    const part = v.part.trim() ? Number(v.part) : 0;
    if (v.part.trim() && !(part > 0 && part < 100))
      throw Error(`${label}: the vendor's part is between 1 and 99%.`);
    const cost = v.cost.trim() ? Math.round(Number(v.cost) * 100) : undefined;
    if (cost !== undefined && !(cost >= 0))
      throw Error(`${label}: enter the expected cost, or leave it empty.`);
    const payee = payees.find((p) => p.name.trim().toLowerCase() === v.name.trim().toLowerCase());
    return {
      name: v.name.trim(),
      ...(payee ? { payeeId: payee.id } : {}),
      ...(cost !== undefined ? { cost } : {}),
      ...(part ? { share: part } : {}),
    };
  };
  const changed = touched.filter(
    (s) =>
      peopleOf(s).join() !== current(s).join() ||
      !sameVendor(vendorOf(s), currentVendor(s)) ||
      (s === stage && !draft),
  );
  const save = async () => {
    setError('');
    try {
      if (draft) {
        const vendors: AssignVendors = { ...(draft.vendors ?? {}) };
        for (const s of touched) {
          const v = savedVendor(s);
          if (v) vendors[s] = v;
          else delete vendors[s];
        }
        draft.onApply({ ...draft.value, ...picks }, vendors);
        onClose();
        return;
      }
      const vendors = new Map(changed.map((s) => [s, savedVendor(s)]));
      await team.save(
        jobs.flatMap((job) =>
          changed.map(
            (s) =>
              assignEvent(
                team.ledger,
                job,
                s,
                peopleOf(s),
                team.actor,
                undefined,
                vendors.get(s),
              ) as TeamEvent,
          ),
        ),
      );
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const anyone = touched.some((s) => peopleOf(s).length || vendorOf(s).on);
  return (
    <Modal
      title={draft || jobs.length === 1 ? w('Assign job') : w(`Assign ${jobs.length} jobs`)}
      busy={team.busy}
      onClose={onClose}
      footer={
        <div className="dialog-action-buttons">
          <button type="button" className="secondary" disabled={team.busy} onClick={onClose}>
            <Icon name="close" /> Cancel
          </button>
          <button type="button" disabled={team.busy} onClick={() => void save()}>
            <Icon name="save" />{' '}
            {draft ? 'Done' : anyone || ids.length || vendor.on ? 'Save assignment' : 'Clear assignment'}
          </button>
        </div>
      }
    >
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {jobs.length > 1 && (
        <p className="muted">
          The same people are assigned to each of the {jobs.length} jobs, replacing who was assigned.
        </p>
      )}
      {draft && <p className="muted">Assigned when the sale is saved.</p>}
      <label>
        Assign
        <select aria-label="Assign" value={stage} onChange={(e) => setStage(e.target.value)}>
          <option value="">{w('The whole job')}</option>
          {stages.map((s: string) => {
            const n = peopleOf(s).length + (vendorOf(s).on ? 1 : 0);
            return (
              <option key={s} value={s}>
                Only {stageName(s)}
                {n ? ` (${n})` : ''}
              </option>
            );
          })}
        </select>
      </label>
      <p className="muted">
        {w(
          'Choose a stage to give it its own people or outside vendor; the whole job covers the stages that have none.',
        )}
      </p>
      <fieldset className="page-limit-list">
        <legend>People</legend>
        {people.map((p) => (
          <label key={p.id} className="check-label">
            <input
              type="checkbox"
              aria-label={`Assign ${p.name}`}
              checked={ids.includes(p.id)}
              onChange={(e) => setIds(e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id))}
            />
            <span className="person-choice">
              {p.name}
              {p.role && <small className="muted"> {p.role}</small>}
            </span>
          </label>
        ))}
        {!people.length && <p className="muted">Add people on Users → Team, or use an outside vendor.</p>}
      </fieldset>
      <fieldset>
        <legend>Outside vendor</legend>
        <label className="check-label">
          <input
            type="checkbox"
            aria-label="Outsource to a vendor"
            checked={vendor.on}
            onChange={(e) => setVendor({ on: e.target.checked })}
          />
          <span>
            {stage
              ? `${stageName(stage)} is outsourced, all of it or part`
              : w('The job is outsourced, all of it or part')}
          </span>
        </label>
        {vendor.on && (
          <div className="form-grid">
            <div>
              <ListedCombobox
                label="Vendor"
                required={false}
                maxLength={120}
                placeholder="Choose from Payees, or type a new name"
                emptyText="No matching payee. You can enter a new name."
                options={[...new Set(payees.map((p) => p.name))]}
                value={vendor.name}
                onChange={(name) => setVendor({ name })}
              />
            </div>
            <label>
              Vendor&apos;s part (%)
              <input
                aria-label="Vendor's part"
                type="number"
                inputMode="decimal"
                min="1"
                max="99"
                placeholder={ids.length ? 'The rest' : 'All of it'}
                value={vendor.part}
                onChange={(e) => setVendor({ part: e.target.value })}
              />
            </label>
            <label>
              Expected cost (₦)
              <input
                aria-label="Expected cost"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                placeholder="Optional"
                value={vendor.cost}
                onChange={(e) => setVendor({ cost: e.target.value })}
              />
            </label>
          </div>
        )}
        {vendor.on && (
          <p className="muted">
            Filled in for you when the stage is marked done: the vendor, its part and the cost, to check then.
            Nothing is spent until then.
          </p>
        )}
      </fieldset>
    </Modal>
  );
}
