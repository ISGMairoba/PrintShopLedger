// Enter from sheet (plans/job-sheets.md, step 3): what was written on a printed job list goes back
// into the app. Each stage finished on paper moves the job on, at the time written (up to 7 days
// back), marked with the list's number; who did it is recorded by Team work.
import { jobWorkflow } from './business-options.mjs';
import { materialConfirmDue } from './material-choice.mjs';
import { jobRef, workStagesOf } from './job-sheet.mjs';
import { assignedTo } from './team.mjs';

export const SHEET_DAYS = 7;
const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;

/** A job by its number as printed (#3222F0C8, 3222f0c8 or the whole id). */
export function jobByNumber(jobs, typed) {
  const t = String(typed ?? '')
    .trim()
    .replace(/^#/, '')
    .toLowerCase();
  if (t.length < 6) return null;
  const found = jobs.filter((j) => j.id.toLowerCase().startsWith(t));
  return found.length === 1 ? found[0] : null;
}

/**
 * The stages still to enter: from the current one (or the first work stage of a job not started),
 * each with who is assigned. started: the job has not started its first stage yet, so the first
 * row also asks when it started.
 */
export function sheetEntryRows(ledger, job) {
  const current = job.productionStatus ?? 'Added';
  const stages = workStagesOf(job);
  const at = stages.indexOf(current);
  const rows = (at < 0 ? (current === 'Added' ? stages : []) : stages.slice(at)).map((stage) => ({
    stage,
    assigned: assignedTo(ledger, job, stage),
  }));
  return { rows, notStarted: at < 0 && current === 'Added' };
}

const parse = (text) => (text ? Date.parse(text) : Number.NaN);

/**
 * The stage moves for what was written: rows [{ stage, started?, finished, personIds }] in order,
 * filled from the first; a row without a finished time ends the entry. Returns { events, work:
 * [{ stage, doneAt, personIds }], last } or throws a problem to fix. sheet: the list's number.
 * @param {any} job
 * @param {{ stage: string, started?: string, finished: string, personIds?: string[] }[]} entries
 * @param {{ actor: { id: string, label: string }, sheet?: string, now?: number }} options
 */
export function sheetEntryEvents(job, entries, { actor, sheet = '', now = Date.now() }) {
  if (job.hold) throw Error('This job is on hold. Resume it before entering the sheet.');
  const flow = jobWorkflow(job);
  const filled = [];
  for (const e of entries) {
    if (!e.finished) break;
    filled.push(e);
  }
  if (entries.slice(filled.length).some((e) => e.finished))
    throw Error('Fill in the stages in order: a stage after an empty one was filled.');
  if (!filled.length && !entries[0]?.started) throw Error('Write in when at least one stage finished.');
  // Paper times are to the minute: a minute's slack before the job was added or the stage began.
  const earliest = Math.max(Date.parse(job.createdAt) - MINUTE, now - SHEET_DAYS * DAY);
  let previous = Date.parse(job.stageAt ?? job.createdAt);
  const check = (time, label) => {
    if (Number.isNaN(time)) throw Error(`${label}: enter the date and time written on the sheet.`);
    if (time > now + 5 * MINUTE) throw Error(`${label}: the time is in the future.`);
    if (time < earliest)
      throw Error(`${label}: only times from the last ${SHEET_DAYS} days, and not before the job was added.`);
    if (time < previous - MINUTE) throw Error(`${label}: the time is before the stage before it.`);
    // Within the minute's slack, the stage begins when the one before it did (as the server keeps it).
    previous = Math.max(time, previous);
    return new Date(previous).toISOString();
  };
  // The moves: into the first stage when it had not started, then past each finished one.
  const moves = [];
  const current = job.productionStatus ?? 'Added';
  if (current === 'Added' && entries[0]) {
    const at = check(parse(entries[0].started || entries[0].finished), `${entries[0].stage} started`);
    moves.push({ to: entries[0].stage, at });
  }
  const work = [];
  for (const e of filled) {
    const at = check(parse(e.finished), `${e.stage} finished`);
    const next = flow[flow.indexOf(e.stage) + 1];
    if (!next) throw Error(`${e.stage}: nothing comes after it.`);
    moves.push({ to: next, at });
    work.push({ stage: e.stage, doneAt: at, personIds: e.personIds ?? [] });
  }
  // A move that needs the materials confirmed stops the entry there.
  let version = job.version ?? 1;
  let status = current;
  const events = [];
  for (const m of moves) {
    if (materialConfirmDue({ ...job, productionStatus: status }, m.to))
      throw Error(
        `Confirm the materials used on ${jobRef(job)} first (open the job), then enter the stages after it.`,
      );
    events.push({
      id: crypto.randomUUID(),
      kind: 'job.status_changed',
      data: {
        id: job.id,
        baseVersion: version,
        status: m.to,
        stageAt: m.at,
        ...(sheet.trim() ? { sheet: sheet.trim().slice(0, 40) } : {}),
        modifiedBy: actor.id,
        modifiedByLabel: actor.label,
        modifiedAt: new Date(now).toISOString(),
      },
    });
    version += 1;
    status = m.to;
  }
  return { events, work, last: status };
}
