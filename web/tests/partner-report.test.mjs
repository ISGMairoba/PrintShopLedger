import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectingInParts,
  costAbovePrice,
  lowPartnerStock,
  partnerCustomers,
  partnerReport,
  partnerSections,
  partnerUnitCost,
  stockAgeDays,
} from '../src/partner-report.mjs';
import { collectsTogether, handoverProblem } from '../src/job-handover.mjs';

const item = {
  id: 's1',
  customerId: 'sara',
  agreedStock: 200,
  refillAt: 80,
  batchSize: 250,
  collectRule: 'together',
  status: 'active',
  onHand: 50,
  endRule: 'writeOff',
  createdAt: '2026-11-01T08:00:00Z',
  moves: [
    { kind: 'built', quantity: 250, onHand: 250, at: '2026-11-02T08:00:00Z' },
    { kind: 'sold', quantity: -180, onHand: 70, at: '2026-11-20T08:00:00Z' },
    { kind: 'set', quantity: -20, reason: 'Counted', onHand: 50, at: '2026-12-01T08:00:00Z' },
  ],
};
const ledger = () => ({
  customers: [
    { id: 'sara', name: 'Sara' },
    { id: 'ade', name: 'Ade' },
  ],
  // A jotter at ₦500, costing ₦300 a piece to make (service cost).
  services: [{ id: 's1', description: 'A6 jotter', price: 50000, costing: { amount: 30000, per: 1 } }],
  materials: [],
  expenses: [],
  jobs: [
    {
      id: 'b1',
      serviceId: 's1',
      quantity: 250,
      amount: 0,
      createdAt: '2026-11-02T08:00:00Z',
      productionStatus: 'Completed',
      partnerBuild: { itemId: 's1', quantity: 250, design: 1 },
      materialNeeded: 0,
    },
    {
      id: 'j1',
      serviceId: 's1',
      quantity: 180,
      amount: 180 * 50000,
      createdAt: '2026-11-20T08:00:00Z',
      productionStatus: 'Completed',
      partner: { itemId: 's1', fromStock: 180, toMake: 0, made: 0, design: 1 },
      materialNeeded: 0,
    },
  ],
  partnerItems: [item],
});

test('Partners report: sales, cost, profit, stock held, its age and what was written off', () => {
  const r = partnerReport(ledger(), '2026-11-01', '2026-12-31', new Date('2026-12-06T08:00:00Z'));
  const row = r.rows[0];
  assert.equal(row.sold, 180);
  assert.equal(row.sales, 9000000);
  // The build (250 × ₦300) and the sale (180 × ₦300) both count their cost.
  assert.equal(row.cost, 250 * 30000 + 180 * 30000);
  assert.equal(row.unitCost, 30000);
  assert.equal(row.value, 50 * 30000);
  assert.equal(row.writtenOff, 20);
  assert.equal(row.ageDays, 34);
  assert.equal(row.low, true);
  assert.equal(r.partners[0].partner, 'Sara');
  const sections = partnerSections(r, { money: (k) => (k / 100).toFixed(2) });
  assert.equal(sections[1].rows[0][9], '20 (6000.00)');
  assert.deepEqual(
    lowPartnerStock(ledger()).map((p) => p.id),
    ['s1'],
  );
  assert.ok(partnerCustomers(ledger()).has('sara'));
});

test('Partners: warns when making one costs more than the fixed price', () => {
  const l = ledger();
  assert.equal(costAbovePrice(l, item), null);
  l.services[0].costing.amount = 60000;
  // The build job's cost per piece now: ₦600 against a ₦500 price.
  assert.deepEqual(costAbovePrice(l, item), { cost: 60000, price: 50000 });
  assert.equal(partnerUnitCost({ ...l, jobs: [] }, item), 60000);
});

test('Partners: stock age goes first made, first used', () => {
  const now = new Date('2026-12-06T08:00:00Z');
  const fresh = {
    ...item,
    onHand: 100,
    moves: [
      { kind: 'built', quantity: 100, at: '2026-11-01T08:00:00Z' },
      { kind: 'built', quantity: 100, at: '2026-12-01T08:00:00Z' },
      { kind: 'sold', quantity: -100, at: '2026-12-02T08:00:00Z' },
    ],
  };
  assert.equal(stockAgeDays(fresh, now), 5);
  assert.equal(stockAgeDays({ ...fresh, onHand: 0 }, now), null);
});

test('Partners: collected all together unless the agreement allows parts', () => {
  const l = ledger();
  const job = { ...l.jobs[1], productionStatus: 'Completed', quantity: 300, partner: { itemId: 's1' } };
  assert.equal(collectsTogether(l, job), true);
  assert.match(handoverProblem(job, 100, true), /collects everything together/);
  l.partnerItems = [{ ...item, collectRule: 'parts' }];
  assert.equal(collectsTogether(l, job), false);
  assert.equal(collectsTogether(l, { id: 'x' }), false, 'other jobs are not partner jobs');
  const collecting = {
    ...job,
    productionStatus: 'Printing',
    progress: { done: 300, collected: 200, handovers: [] },
  };
  assert.deepEqual(
    collectingInParts({ ...l, jobs: [collecting] }).map((p) => `${p.collected} of ${p.total}`),
    ['200 of 300'],
  );
});
