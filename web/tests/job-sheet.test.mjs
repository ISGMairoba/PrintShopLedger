import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pendingJob,
  sheetJobs,
  sheetModel,
  sheetRows,
  sheetSections,
  timeLeftWords,
  validJobSheetSettings,
} from '../src/job-sheet.mjs';

const now = Date.parse('2026-11-28T10:00:00Z');
const hours = (n) => new Date(now + n * 3600000).toISOString();
const flow = ['Added', 'Design', 'Printing', 'Binding', 'Completed', 'Collected'];
const job = (id, fields = {}) => ({
  id,
  customerId: 'c1',
  service: 'Jotters',
  description: 'Jotter soft cover',
  amount: 2000000,
  quantity: 40,
  createdAt: hours(-48),
  workflow: flow,
  productionStatus: 'Printing',
  stageAt: hours(-3),
  dueAt: hours(30),
  ...fields,
});
const ledger = {
  customers: [
    { id: 'c1', name: 'Sara Aminu', phone: '08031234567' },
    { id: 'c2', name: 'Bello Prints', phone: '08099999999' },
  ],
  payments: [],
  teamPeople: [
    { id: 'p-ada', name: 'Ada' },
    { id: 'p-tunde', name: 'Tunde' },
  ],
  jobAssignments: [
    { jobId: 'aaaaaaaa-1', stage: 'Printing', personIds: ['p-ada'] },
    { jobId: 'aaaaaaaa-1', stage: 'Binding', personIds: ['p-tunde'] },
    { jobId: 'bbbbbbbb-2', stage: '', personIds: ['p-ada'] },
  ],
  workRecords: [
    {
      id: 'w1',
      jobId: 'aaaaaaaa-1',
      stage: 'Design',
      unit: 'percent',
      shares: [{ personId: 'p-tunde', share: 100 }],
      doneAt: hours(-3),
      recordedAt: hours(-3),
      status: 'recorded',
    },
  ],
  jobs: [],
};
const a = job('aaaaaaaa-1');
const b = job('bbbbbbbb-2', { customerId: 'c2', productionStatus: 'Design', dueAt: hours(-2), createdAt: hours(-10), quantity: 5 });
const c = job('cccccccc-3', { productionStatus: 'Completed', dueAt: hours(5) });
const d = job('dddddddd-4', { productionStatus: 'Cancelled' });
const e = job('eeeeeeee-5', { dueAt: undefined, createdAt: hours(-100) });
ledger.jobs = [a, b, c, d, e];

test('Job list: pending jobs, filtered and sorted, late first', () => {
  const pending = ledger.jobs.filter(pendingJob);
  assert.deepEqual(pending.map((j) => j.id[0]), ['a', 'b', 'e']);
  assert.deepEqual(sheetJobs(ledger, pending, { now }).map((j) => j.id[0]), ['b', 'a', 'e']);
  assert.deepEqual(sheetJobs(ledger, pending, { sort: 'added', now }).map((j) => j.id[0]), ['e', 'a', 'b']);
  assert.deepEqual(sheetJobs(ledger, pending, { sort: 'stage', now }).map((j) => j.id[0]), ['b', 'a', 'e']);
  assert.deepEqual(sheetJobs(ledger, pending, { sort: 'customer', now }).map((j) => j.id[0]), ['b', 'a', 'e']);
  assert.deepEqual(sheetJobs(ledger, pending, { due: 'late', now }).map((j) => j.id[0]), ['b']);
  assert.deepEqual(sheetJobs(ledger, pending, { stage: 'Printing', now }).map((j) => j.id[0]), ['a', 'e']);
  // Picked jobs may include a completed one, never a cancelled one.
  assert.deepEqual(sheetJobs(ledger, [c, d], { now }).map((j) => j.id[0]), ['c']);
  assert.equal(timeLeftWords(a, now), '30 hours left');
  assert.equal(timeLeftWords(b, now), 'late by 2 hours');
  assert.equal(timeLeftWords(e, now), '');
});

test('Job list: each stage, done ones filled in from the app', () => {
  const rows = sheetRows(ledger, a);
  assert.deepEqual(rows.map((r) => [r.stage, r.state]), [['Design', 'done'], ['Printing', 'now'], ['Binding', 'next']]);
  assert.deepEqual(rows[0].doneBy, ['Tunde']);
  assert.equal(rows[0].finishedAt, hours(-3));
  assert.equal(rows[1].startedAt, hours(-3));
  assert.deepEqual(rows[1].assigned, ['p-ada']);
  assert.equal(rows[2].startedAt, '');
  // Time to the due date shared between the stages left (no set times).
  assert.equal(rows[1].target, '16.5 hours');
});

test('Job list per person: their stages only, with what comes before', () => {
  const jobs = sheetJobs(ledger, ledger.jobs.filter(pendingJob), { now });
  const each = sheetSections(ledger, jobs, { mode: 'each' });
  assert.deepEqual(each.map((s) => s.title), ['Ada', 'Tunde', 'Not assigned']);
  const ada = each[0];
  assert.deepEqual(ada.jobs.map((x) => [x.job.id[0], x.rows.map((r) => r.stage)]), [
    ['b', ['Design', 'Printing', 'Binding']],
    ['a', ['Printing']],
  ]);
  assert.equal(ada.jobs[1].before, 'After Design by Tunde');
  assert.equal(each[1].jobs[0].before, 'Waits for Printing by Ada');
  assert.deepEqual(each[2].jobs.map((x) => x.job.id[0]), ['e']);
  assert.deepEqual(sheetSections(ledger, jobs, { mode: 'p-tunde' }).map((s) => s.jobs.length), [1]);
  assert.equal(sheetSections(ledger, jobs, { mode: 'each', unassigned: false }).length, 2);
});

test('Job list model: no prices or phone unless chosen', () => {
  const sections = sheetSections(ledger, [a], { mode: 'all' });
  const plain = sheetModel(ledger, sections, { now, printedBy: 'Admin' }).sections[0].jobs[0];
  assert.equal(plain.ref, '#AAAAAAAA');
  assert.equal(plain.customer, 'Sara Aminu');
  assert.equal(plain.phone, '');
  assert.equal(plain.price, '');
  assert.equal(plain.rows[0].doneBy, 'Tunde');
  assert.equal(plain.rows[1].assigned, 'Ada');
  const full = sheetModel(ledger, sections, { now, prices: true, phone: true }).sections[0].jobs[0];
  assert.equal(full.phone, '08031234567');
  assert.match(full.price, /^₦20,000\.00 · balance ₦20,000\.00$/);
});

test('Job list settings: defaults and checks', () => {
  assert.deepEqual(validJobSheetSettings(undefined), {
    printRank: 2,
    enterRank: 2,
    prices: false,
    phone: false,
    sort: 'timeLeft',
  });
  assert.throws(() => validJobSheetSettings({ printRank: 1 }));
  assert.throws(() => validJobSheetSettings({ sort: 'price' }));
});
