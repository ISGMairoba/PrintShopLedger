import test from 'node:test';
import assert from 'node:assert/strict';
import { indexLedger, differences, recoverLedger } from '../src/ledger-verification.mjs';
const ledger = {
  jobs: Array.from({ length: 4000 }, (_, i) => ({ id: 'j' + i, amount: i })),
  payments: [],
  historySummary: { cutoff: '2026-10-01' },
};
test('verify missing, stale, extra and reordered records while retaining unchanged blocks', async () => {
  const saved = structuredClone(ledger);
  saved.jobs.splice(400, 1);
  saved.jobs[500].amount = 99;
  saved.jobs.splice(700, 0, { id: 'extra' });
  saved.jobs.unshift(saved.jobs.pop());
  saved.reminders = [{ id: 'old' }];
  const local = await indexLedger(saved);
  const repair = await differences(ledger, local.blocks.keys(), '22');
  assert.ok(repair.changed.length < local.blocks.size);
  assert.deepEqual((await recoverLedger(local, repair, '20')).ledger, ledger);
  assert.equal(saved.jobs[0].id, 'j3999');
});
test('identical ledgers exchange no record blocks and stale, corrupt or interrupted repairs fail closed', async () => {
  const local = await indexLedger(ledger);
  const fresh = await differences(ledger, local.blocks.keys(), '22');
  assert.equal(fresh.changed.length, 0);
  await assert.rejects(recoverLedger(local, fresh, '23'));
  await assert.rejects(recoverLedger(local, { ...fresh, order: [] }, '20'));
  const empty = await indexLedger({});
  await assert.rejects(recoverLedger(empty, fresh, '20'));
  const repair = await differences(ledger, [], '22');
  repair.changed[0][1] = [];
  await assert.rejects(recoverLedger(empty, repair, '20'));
});
