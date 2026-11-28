// Printed job lists (plans/job-sheets.md): the open jobs with a table per job to write, by hand,
// when each stage started and finished and who did it, for people working without the app.
import { jobWorkflow } from './business-options.mjs';
import { jobBalanceFast } from './balances.mjs';
import { stagePlan, stageStartedAt, stageTarget } from './stage-time.mjs';
import { assignedTo, assignedVendor, personName, teamPeople } from './team.mjs';
import { minutesLabel } from './workflow-steps.mjs';
import { SHEET_SORTS } from './job-sheet-settings.mjs';

export { SHEET_DUE, SHEET_SORTS, defaultJobSheets, validJobSheetSettings } from './job-sheet-settings.mjs';

const HOUR = 3600000;
const DONE = ['Completed', 'Collected', 'Cancelled'];
/** Stages that are not work: the order taken, and the ends. */
const NOT_WORK = ['Added', ...DONE];

/** Work still to do: not completed, collected or cancelled. */
export const pendingJob = (job) => !DONE.includes(job.productionStatus ?? 'Added');
export const jobRef = (job) => `#${job.id.slice(0, 8).toUpperCase()}`;
/** The work stages of a job, in order (not Added, Completed, Collected or Cancelled). */
export const workStagesOf = (job) => jobWorkflow(job).filter((s) => !NOT_WORK.includes(s));

const dueTime = (job) => (job.dueAt && !Number.isNaN(Date.parse(job.dueAt)) ? Date.parse(job.dueAt) : null);
const endOfDay = (now) => {
  const lagos = new Date(now + HOUR); // Africa/Lagos is UTC+1 all year.
  lagos.setUTCHours(23, 59, 59, 999);
  return lagos.getTime() - HOUR;
};

/**
 * The jobs for a list, filtered and sorted. jobs: the ones chosen (or every pending one).
 * @param {any} ledger
 * @param {any[]} jobs
 * @param {{ stage?: string, due?: string, sort?: string, now?: number }} [options]
 */
export function sheetJobs(
  ledger,
  jobs,
  { stage = '', due = 'any', sort = 'timeLeft', now = Date.now() } = {},
) {
  const limit =
    due === 'today'
      ? endOfDay(now)
      : due === '3' || due === '7'
        ? endOfDay(now + Number(due) * 24 * HOUR)
        : null;
  const list = jobs.filter((job) => {
    if ((job.productionStatus ?? 'Added') === 'Cancelled') return false;
    if (stage && (job.productionStatus ?? 'Added') !== stage) return false;
    const at = dueTime(job);
    if (due === 'late') return at !== null && at < now && pendingJob(job);
    if (limit !== null) return at !== null && at <= limit;
    return true;
  });
  const names = new Map((ledger.customers ?? []).map((c) => [c.id, (c.name ?? '').toLowerCase()]));
  const stageIndex = (job) => jobWorkflow(job).indexOf(job.productionStatus ?? 'Added');
  const byDue = (a, b) => (dueTime(a) ?? Infinity) - (dueTime(b) ?? Infinity);
  const compare =
    {
      timeLeft: byDue,
      added: (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
      stage: (a, b) => stageIndex(a) - stageIndex(b) || byDue(a, b),
      customer: (a, b) =>
        (names.get(a.customerId) ?? '').localeCompare(names.get(b.customerId) ?? '') || byDue(a, b),
      quantity: (a, b) => (b.quantity ?? 1) - (a.quantity ?? 1) || byDue(a, b),
      number: (a, b) => a.id.localeCompare(b.id),
    }[sort] ?? byDue;
  return [...list].sort((a, b) => compare(a, b) || a.id.localeCompare(b.id));
}

/** The latest work record of a job's stage (not a redo), or null. */
function recordOf(ledger, jobId, stage) {
  const list = (ledger.workRecords ?? []).filter((r) => r.jobId === jobId && r.stage === stage && !r.redo);
  return list.sort((a, b) => Date.parse(a.doneAt) - Date.parse(b.doneAt)).at(-1) ?? null;
}

/**
 * One row per work stage: done stages filled in from the app (when and who), the rest left to
 * write on. Each row: { stage, state: 'done'|'now'|'next', target (words or ''), startedAt,
 * finishedAt, doneBy (names), assigned (ids), qty }.
 */
export function sheetRows(ledger, job, stageHours = {}) {
  const stages = workStagesOf(job);
  const current = job.productionStatus ?? 'Added';
  const flow = jobWorkflow(job);
  const at = flow.indexOf(current);
  const plan = stagePlan(job, stageHours);
  let previousEnd = job.createdAt;
  return stages.map((stage) => {
    const index = flow.indexOf(stage);
    const state = DONE.includes(current) || index < at ? 'done' : index === at ? 'now' : 'next';
    const hours =
      stageTarget(job, stage) ?? (plan?.allowances?.[stage] ? plan.allowances[stage] / HOUR : null);
    const record = state === 'done' ? recordOf(ledger, job.id, stage) : null;
    const row = {
      stage,
      state,
      target: hours ? minutesLabel(hours * 60) : '',
      startedAt: state === 'done' ? previousEnd : state === 'now' ? stageStartedAt(job) : '',
      finishedAt: record?.doneAt ?? '',
      doneBy: record
        ? [
            ...record.shares.map((s) => personName(ledger, s.personId)),
            ...(record.vendor ? [record.vendor.name] : []),
          ].filter(Boolean)
        : [],
      assigned: assignedTo(ledger, job, stage),
      vendor: assignedVendor(ledger, job, stage)?.name ?? '',
      qty: state === 'done' ? (job.quantity ?? '') : state === 'now' ? (job.progress?.done ?? '') : '',
    };
    if (record?.doneAt) previousEnd = record.doneAt;
    return row;
  });
}

/** "3 days left", "late by 5 hours", or "" without a due date. */
export function timeLeftWords(job, now = Date.now()) {
  const at = dueTime(job);
  if (at === null || !pendingJob(job)) return '';
  const ms = at - now;
  return ms >= 0 ? `${minutesLabel(ms / 60000)} left` : `late by ${minutesLabel(-ms / 60000)}`;
}

/**
 * Who each part of the list is for. mode: 'all' (one list), 'each' (a page per person) or a
 * person's id. Per person, a job shows only that person's stages still to do; with unassigned, a
 * last part lists the stages no one is assigned to.
 * @returns {{ title: string, personId?: string, jobs: { job: any, rows: any[], before: string }[] }[]}
 */
export function sheetSections(
  ledger,
  jobs,
  { mode = 'all', unassigned = true, stageHours = {}, stage = (s) => s } = {},
) {
  const rowsOf = new Map(jobs.map((job) => [job.id, sheetRows(ledger, job, stageHours)]));
  if (mode === 'all')
    return [{ title: 'All jobs', jobs: jobs.map((job) => ({ job, rows: rowsOf.get(job.id), before: '' })) }];
  const pick = (job, keep) => {
    const rows = rowsOf.get(job.id);
    const mine = rows.filter((r) => r.state !== 'done' && keep(r));
    if (!mine.length) return null;
    // What comes just before this person's first stage, when someone else does it.
    const first = rows.indexOf(mine[0]);
    const prev = first > 0 ? rows[first - 1] : null;
    const by = prev && (prev.doneBy.length ? prev.doneBy : prev.assigned.map((id) => personName(ledger, id)));
    const before =
      prev && !keep(prev)
        ? `${prev.state === 'done' ? 'After' : 'Waits for'} ${stage(prev.stage)}${by?.length ? ` by ${by.join(', ')}` : ''}`
        : '';
    return { job, rows: mine, before };
  };
  const people = /** @type {any[]} */ (teamPeople(ledger)).filter((p) => !p.archived);
  const chosen = mode === 'each' ? people : people.filter((p) => p.id === mode);
  const sections = chosen
    .map((p) => ({
      title: p.name,
      personId: p.id,
      jobs: jobs.map((job) => pick(job, (r) => r.assigned.includes(p.id))).filter(Boolean),
    }))
    .filter((s) => s.jobs.length || mode !== 'each');
  if (unassigned && mode === 'each') {
    const rest = jobs.map((job) => pick(job, (r) => !r.assigned.length && !r.vendor)).filter(Boolean);
    if (rest.length) sections.push({ title: 'Not assigned', jobs: rest });
  }
  return sections;
}

const when = new Intl.DateTimeFormat('en-NG', {
  timeZone: 'Africa/Lagos',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
export const sheetTime = (iso) => (iso && !Number.isNaN(Date.parse(iso)) ? when.format(new Date(iso)) : '');
const naira = (kobo) =>
  `₦${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Everything a printed list shows, ready to draw.
 * @param {any} ledger
 * @param {ReturnType<typeof sheetSections>} sections
 * @param {{ business?: string, printedBy?: string, prices?: boolean, phone?: boolean, sort?: string,
 *   stage?: (s: string) => string, now?: number }} [options]
 */
export function sheetModel(ledger, sections, options = {}) {
  const {
    business = '',
    printedBy = '',
    prices = false,
    phone = false,
    sort = 'timeLeft',
    now = Date.now(),
  } = options;
  const stage = options.stage ?? ((s) => s);
  const customers = new Map((ledger.customers ?? []).map((c) => [c.id, c]));
  const printedAt = new Date(now).toISOString();
  return {
    business,
    printedAt,
    printedBy,
    /** Matches the paper to the app later (Enter from sheet). */
    number: `JS-${Math.floor(now / 60000)
      .toString(36)
      .toUpperCase()}`,
    sortLabel: (SHEET_SORTS.find(([k]) => k === sort) ?? SHEET_SORTS[0])[1],
    sections: sections.map((section) => ({
      title: section.title,
      jobs: section.jobs.map(({ job, rows, before }) => {
        const customer = customers.get(job.customerId);
        const size =
          job.width && job.height
            ? `${job.width} × ${job.height}${job.measurementUnit ? ` ${job.measurementUnit}` : ''}`
            : '';
        const owed = prices ? jobBalanceFast(ledger, job).outstanding : 0;
        return {
          id: job.id,
          ref: jobRef(job),
          item: (job.description || job.service || '').trim(),
          quantity: job.quantity ?? 1,
          size,
          customer: customer?.name ?? '',
          phone: phone ? (customer?.phone ?? '') : '',
          stage: job.hold
            ? `${stage(job.productionStatus ?? 'Added')} (on hold: ${job.hold.reason})`
            : stage(job.productionStatus ?? 'Added'),
          due: sheetTime(job.dueAt),
          timeLeft: timeLeftWords(job, now),
          late: dueTime(job) !== null && dueTime(job) < now && pendingJob(job),
          price: prices ? `${naira(job.amount)}${owed > 0 ? ` · balance ${naira(owed)}` : ' · paid'}` : '',
          before,
          rows: rows.map((r) => ({
            stage: stage(r.stage),
            state: r.state,
            target: r.target,
            started: sheetTime(r.startedAt),
            finished: sheetTime(r.finishedAt),
            qty: r.qty === '' ? '' : String(r.qty),
            doneBy: r.doneBy.join(', '),
            assigned: [
              ...r.assigned.map((id) => personName(ledger, id)),
              ...(r.vendor ? [`outsourced: ${r.vendor}`] : []),
            ]
              .filter(Boolean)
              .join(', '),
          })),
        };
      }),
    })),
  };
}
