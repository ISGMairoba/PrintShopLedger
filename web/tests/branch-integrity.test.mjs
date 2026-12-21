import assert from 'node:assert/strict';
import test from 'node:test';
import { allBranchesLedger, branchLedger, setLocalBranch } from '../src/branches.mjs';
import { prepareCheckout } from '../src/checkout.mjs';
import { applyEvent } from '../src/domain.mjs';
import { commissionBalance } from '../src/team-payouts.mjs';
import { actor, fixture, id } from './pricing-fixture.mjs';

const b = 'b-branch2';

test('owner checkout replay ignores earlier Main debt and wallet without dropping the new sale', () => {
  const { ledger, input } = fixture();
  ledger.jobs = [
    { id: id(71), customerId: input.customerId, amount: 500000, createdAt: '2026-01-01T00:00:00Z' },
  ];
  ledger.payments = [{ id: id(72), customerId: input.customerId, walletAdded: 200000, allocations: [] }];
  setLocalBranch(b);
  try {
    const sale = prepareCheckout(branchLedger(ledger, b), { ...input, useWallet: true }, actor);
    assert.equal(sale.data.walletUsed, 0);
    assert.equal(sale.data.outstandingBefore, sale.data.total);
    const after = applyEvent(ledger, sale);
    assert.equal(after.jobs.length, 2);
    assert.equal(after.jobs.find((j) => j.id === input.lines[0].id).branchId, b);
    assert.equal(after.payments.find((p) => p.id === sale.id).allocations[0].jobId, input.lines[0].id);
    assert.throws(
      () => prepareCheckout(ledger, { ...input, override: [{ jobId: id(71), amount: 100 }] }, actor),
      /allocation/,
    );
  } finally {
    setLocalBranch('main');
  }
});

test('all locations include stores and use pending local quantities once', () => {
  const ledger = {
    materials: [{ id: 'm', available: 5 }],
    locationStock: [
      { location: 'main', materialId: 'm', available: 6 },
      { location: b, materialId: 'm', available: 20 },
      { location: 'store', materialId: 'm', available: 75 },
    ],
    stockValues: [{ location: 'main' }, { location: b }],
    lateCosts: [{ location: 'main' }],
    stockCounts: [{ branch: b }, { branch: 'main' }],
  };
  const all = allBranchesLedger(ledger);
  assert.equal(all.materials[0].available, 100);
  assert.equal(allBranchesLedger(all).materials[0].available, 100);
  const selected = branchLedger(ledger, b);
  assert.equal(selected.materials[0].available, 20);
  assert.deepEqual(selected.stockValues, [{ location: b }]);
  assert.deepEqual(selected.stockCounts, [{ branch: b }]);
  assert.deepEqual(selected.lateCosts, []);
  assert.equal(ledger.materials[0].available, 5);
});

test('only the paying branch deducts a commission payout, retaining ambiguous history for review', () => {
  const ledger = {
    jobs: [
      { id: 'one', amount: 600000 },
      { id: 'two', amount: 400000, branchId: b },
    ].map((j) => ({ ...j, productionStatus: 'Completed', createdAt: '2026-11-20T08:00:00Z' })),
    teamPeople: [{ id: 'ada', name: 'Ada' }],
    teamTerms: [{ id: 'ada', commission: { kind: 'percent', rate: 10 } }],
    workRecords: ['one', 'two'].map((jobId) => ({
      id: jobId,
      jobId,
      stage: 'Printing',
      status: 'confirmed',
      unit: 'percent',
      shares: [{ personId: 'ada', share: 100 }],
      doneAt: '2026-11-21T08:00:00Z',
      recordedAt: '2026-11-21T08:00:00Z',
    })),
    expenses: [{ id: 'ex' }],
    teamPayouts: [{ personId: 'ada', expenseId: 'ex', kind: 'payout', amount: 60000 }],
  };
  assert.equal(commissionBalance(allBranchesLedger(ledger), 'ada').balance, 40000);
  assert.equal(commissionBalance(branchLedger(ledger, 'main'), 'ada').balance, 0);
  assert.equal(commissionBalance(branchLedger(ledger, b), 'ada').balance, 40000);
  ledger.teamPayouts.push({ personId: 'ada', kind: 'deduction', amount: 500 });
  assert.equal(branchLedger(ledger, b).unassignedPayouts.length, 1);
  assert.equal(commissionBalance(allBranchesLedger(ledger), 'ada').balance, 39500);
});

test('closing the last assigned branch preserves history and does not grant Main access', async () => {
  const { allowedBranches, hasBranches } = await import('../src/branches.mjs');
  const settings = { branches: [{ id: 'main' }, { id: b, archived: true }], branchAccess: { ada: [b] } };
  assert.equal(hasBranches(settings), true);
  assert.deepEqual(allowedBranches(settings, 'ada'), []);
});
