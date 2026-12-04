import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobByNumber, sheetEntryEvents, sheetEntryRows } from '../src/sheet-entry.mjs';

const now = Date.parse('2026-11-29T12:00:00Z');
const hoursAgo = (n) => new Date(now - n * 3600000).toISOString();
const actor = { id: 'u1', label: 'Admin' };
const job = (fields = {}) => ({
  id: '3222f0c8-1111-4222-8333-444455556666',
  workflow: ['Added', 'Design', 'Printing', 'Binding', 'Completed', 'Collected'],
  productionStatus: 'Design',
  createdAt: hoursAgo(48),
  stageAt: hoursAgo(30),
  version: 3,
  quantity: 40,
  ...fields,
});
const ledger = { jobAssignments: [{ jobId: job().id, stage: 'Printing', personIds: ['ada'] }] };

test('Enter from sheet: the job by its printed number', () => {
  const jobs = [job(), job({ id: '9999aaaa-0000-4000-8000-000000000001' })];
  assert.equal(jobByNumber(jobs, '#3222F0C8')?.id, jobs[0].id);
  assert.equal(jobByNumber(jobs, '3222f0c8')?.id, jobs[0].id);
  assert.equal(jobByNumber(jobs, '#3222'), null);
  assert.equal(jobByNumber(jobs, '#ffffffff'), null);
});

test('Enter from sheet: each finished stage moves the job on at the time written', () => {
  const { rows, notStarted } = sheetEntryRows(ledger, job());
  assert.deepEqual(
    rows.map((r) => `${r.stage}:${r.assigned.join()}`),
    ['Design:', 'Printing:ada', 'Binding:'],
  );
  assert.equal(notStarted, false);
  const { events, work, last } = sheetEntryEvents(
    job(),
    [
      { stage: 'Design', finished: hoursAgo(20), personIds: ['tunde'] },
      { stage: 'Printing', finished: hoursAgo(5), personIds: ['ada'] },
      { stage: 'Binding', finished: '', personIds: [] },
    ],
    { actor, sheet: ' JS-ABC ', now },
  );
  assert.equal(last, 'Binding');
  assert.deepEqual(
    events.map((e) => [e.data.status, e.data.baseVersion, e.data.stageAt, e.data.sheet]),
    [
      ['Printing', 3, hoursAgo(20), 'JS-ABC'],
      ['Binding', 4, hoursAgo(5), 'JS-ABC'],
    ],
  );
  assert.deepEqual(work, [
    { stage: 'Design', doneAt: hoursAgo(20), personIds: ['tunde'] },
    { stage: 'Printing', doneAt: hoursAgo(5), personIds: ['ada'] },
  ]);
});

test('Enter from sheet: a job not started yet starts at the time written', () => {
  const fresh = job({ productionStatus: 'Added', stageAt: undefined, version: 1 });
  assert.equal(sheetEntryRows(ledger, fresh).notStarted, true);
  const { events } = sheetEntryEvents(
    fresh,
    [{ stage: 'Design', started: hoursAgo(40), finished: hoursAgo(30), personIds: [] }],
    { actor, now },
  );
  assert.deepEqual(
    events.map((e) => [e.data.status, e.data.stageAt]),
    [
      ['Design', hoursAgo(40)],
      ['Printing', hoursAgo(30)],
    ],
  );
});

test('Enter from sheet: times out of order, too old or in the future are refused', () => {
  const run = (entries) => () => sheetEntryEvents(job(), entries, { actor, now });
  assert.throws(run([{ stage: 'Design', finished: hoursAgo(40) }]), /before the stage before it/);
  assert.throws(run([{ stage: 'Design', finished: new Date(now + 3600000).toISOString() }]), /future/);
  assert.throws(
    run([
      { stage: 'Design', finished: hoursAgo(10) },
      { stage: 'Printing', finished: hoursAgo(20) },
    ]),
    /before the stage before it/,
  );
  assert.throws(
    run([
      { stage: 'Design', finished: '' },
      { stage: 'Printing', finished: hoursAgo(2) },
    ]),
    /in order/,
  );
  const old = job({ createdAt: hoursAgo(24 * 20), stageAt: hoursAgo(24 * 19) });
  assert.throws(
    () => sheetEntryEvents(old, [{ stage: 'Design', finished: hoursAgo(24 * 10) }], { actor, now }),
    /last 7 days/,
  );
  assert.throws(
    () =>
      sheetEntryEvents(job({ hold: { reason: 'Waiting' } }), [{ stage: 'Design', finished: hoursAgo(2) }], {
        actor,
        now,
      }),
    /on hold/,
  );
});
