import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTeamEvent, assignEvent, assignedTo, assignedVendor, stageWorkEvents } from '../src/team.mjs';

const actor = { id: 'u1', label: 'Owner', level: 4 };
const job = {
  id: 'job-1',
  workflow: ['Added', 'Design', 'Printing', 'Binding', 'Completed', 'Collected'],
  productionStatus: 'Design',
  quantity: 500,
};
const ledger = { teamPeople: [{ id: 'ada', name: 'Ada' }], jobAssignments: [], workRecords: [] };

test('Outsourcing at assignment: a stage given to a vendor, alone or next to the Team', () => {
  let l = applyTeamEvent(ledger, assignEvent(ledger, job, '', ['ada'], actor));
  const e = assignEvent(l, job, 'Printing', [], actor, undefined, {
    name: ' Lagos Press ',
    cost: 4500000,
    share: 0,
  });
  assert.deepEqual(e.data.vendor, { name: 'Lagos Press', cost: 4500000 });
  l = applyTeamEvent(l, e);
  // Printing: the vendor only (not the whole job's people); Binding: the whole job's.
  assert.deepEqual(assignedTo(l, job, 'Printing'), []);
  assert.equal(assignedVendor(l, job, 'Printing')?.name, 'Lagos Press');
  assert.deepEqual(assignedTo(l, job, 'Binding'), ['ada']);
  assert.equal(assignedVendor(l, job, 'Binding'), null);
  // Reassigning the people keeps the vendor unless it is removed.
  l = applyTeamEvent(l, assignEvent(l, job, 'Printing', ['ada'], actor));
  assert.equal(assignedVendor(l, job, 'Printing')?.cost, 4500000);
  l = applyTeamEvent(l, assignEvent(l, job, 'Printing', ['ada'], actor, undefined, null));
  assert.equal(assignedVendor(l, job, 'Printing'), null);
});

test('Each stage can be recorded on its own', () => {
  const events = stageWorkEvents(
    job,
    ['Printing'],
    { unit: 'percent', shares: [], vendor: { name: 'X', cost: 0 } },
    actor,
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].data.stage, 'Printing');
});
