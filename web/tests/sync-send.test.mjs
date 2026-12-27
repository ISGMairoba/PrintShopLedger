// Audit S1 (27 Dec 2026): one refused change must not stop unrelated work, dependent work keeps its
// order, passing failures are never held, and nothing is lost. The queue runs against a pretend server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyLedger } from '../src/domain.mjs';
import { sendPending } from '../src/sync-send.mjs';
import { projectPending } from '../src/sync-dependencies.mjs';

const customer = (id, extra = {}) => ({
  id: `make-${id}`,
  kind: 'customer.created',
  data: {
    id,
    name: id,
    phone: `0803${id}`,
    address: '',
    creditLimit: 0,
    modifiedAt: '2026-12-27T09:00:00Z',
    ...extra,
  },
});
const edit = (id) => ({
  id: `edit-${id}`,
  kind: 'customer.updated',
  data: { id, name: `${id} 2`, baseVersion: 1 },
});
const refuse = (code, message = 'No') => ({ code, message });

function device(pending) {
  let state = { ledger: emptyLedger(), pending };
  const server = { got: [], tried: [], uploads: [], answer: () => null, upload: () => null };
  const at = { now: new Date('2026-12-27T10:00:00Z') };
  return {
    server,
    at,
    get state() {
      return state;
    },
    sync: () =>
      sendPending({
        read: async () => state,
        mutate: async (fn) => (state = fn(state)),
        check: async () => {},
        now: () => at.now,
        send: async (event) => {
          server.tried.push(event.id);
          const error = server.answer(event);
          if (!error) server.got.push(event.id);
          return error;
        },
        upload: async (event, message) => {
          const error = server.upload(event);
          if (!error) server.uploads.push([event.id, message]);
          return error;
        },
      }),
  };
}

test('a refused change waits; unrelated work before and after it is sent in order', async () => {
  const d = device([customer('a'), customer('bad'), edit('bad'), customer('c'), edit('c')]);
  d.server.answer = (e) => (e.id === 'make-bad' ? refuse('P0001', 'Phone number is not valid') : null);
  const done = await d.sync();
  assert.deepEqual(d.server.got, ['make-a', 'make-c', 'edit-c']);
  assert.equal(d.server.tried.includes('edit-bad'), false, 'What depends on it waits with it');
  assert.deepEqual(
    d.state.pending.map((e) => e.id),
    ['make-bad', 'edit-bad'],
    'Nothing is lost',
  );
  assert.equal(done.sent, 3);
  assert.deepEqual(
    done.waiting.map((w) => [w.id, w.message]),
    [['make-bad', 'Phone number is not valid']],
  );
  assert.deepEqual(d.state.syncConflicts ?? {}, {}, 'Not held at the first refusal');
  // The cause is fixed on the server: both go, in order.
  d.server.answer = () => null;
  await d.sync();
  assert.deepEqual(d.server.got.slice(-2), ['make-bad', 'edit-bad']);
  assert.deepEqual([d.state.pending, d.state.syncRefusals], [[], {}]);
});

test('a rule keeps its 5 refusals over 30 minutes before review; malformed data needs two', async () => {
  const d = device([customer('bad'), customer('ok')]);
  d.server.answer = (e) => (e.id === 'make-bad' ? refuse('P0001') : null);
  for (let i = 0; i < 5; i++) {
    d.at.now = new Date(Date.parse('2026-12-27T10:00:00Z') + i * 60000);
    await d.sync();
  }
  assert.deepEqual(d.server.uploads, []);
  d.at.now = new Date('2026-12-27T10:31:00Z');
  await d.sync();
  assert.deepEqual(d.server.uploads, [['make-bad', 'No']]);
  assert.ok(d.state.syncConflicts['make-bad']);
  assert.deepEqual(
    d.state.pending.map((e) => e.id),
    ['make-bad'],
    'Held on the device until it is reviewed',
  );

  for (const code of ['22P02', '23505', '23514']) {
    const m = device([customer('bad'), customer('ok')]);
    m.server.answer = (e) => (e.id === 'make-bad' ? refuse(code) : null);
    await m.sync();
    assert.deepEqual(m.server.uploads, []);
    await m.sync();
    assert.equal(m.server.uploads.length, 1, code);
  }
});

test('a conflict goes to review at once and does not stop the rest', async () => {
  for (const code of ['PT409', '40001', 'P0002']) {
    const d = device([customer('bad'), customer('ok')]);
    d.server.answer = (e) => (e.id === 'make-bad' ? refuse(code) : null);
    await d.sync();
    assert.deepEqual([d.server.got, d.server.uploads.length], [['make-ok'], 1]);
  }
});

test('a passing failure of one change lets the rest go and is never held', async () => {
  for (const code of ['57014', '40P01', '55P03', '42883', 'XX000']) {
    const d = device([customer('slow'), customer('ok')]);
    d.server.answer = (e) => (e.id === 'make-slow' ? refuse(code) : null);
    for (let i = 0; i < 12; i++) {
      d.at.now = new Date(Date.parse('2026-12-27T10:00:00Z') + i * 600000);
      await d.sync();
    }
    assert.deepEqual(d.server.got, ['make-ok'], code);
    assert.deepEqual([d.server.uploads, d.state.syncConflicts ?? {}], [[], {}]);
    assert.deepEqual(
      d.state.pending.map((e) => e.id),
      ['make-slow'],
    );
  }
});

test('no connection or no access stops the queue, and holds nothing', async () => {
  for (const error of [
    { code: '', message: 'TypeError: Failed to fetch' },
    { code: 'PGRST301', message: 'JWT expired' },
    { code: '08006', message: 'connection failure' },
    { code: '42501', message: 'Not allowed' },
    { code: 'PSLSB', message: "This business's subscription has ended." },
    { code: 'P0001', message: 'Business access denied' },
  ]) {
    const d = device([customer('a'), customer('b')]);
    d.server.answer = () => error;
    const refusal = await d.sync().then(
      () => null,
      (e) => e,
    );
    assert.match(refusal.message, /Sync paused/);
    // Changed access is told apart from no connection: the copy is then refreshed (cloud.ts).
    assert.equal(!!refusal.access, !['', '08006'].includes(error.code), error.code);
    assert.deepEqual(d.server.tried, ['make-a'], 'The rest is not tried');
    assert.equal(d.state.pending.length, 2);
    assert.deepEqual([d.state.syncRefusals ?? {}, d.state.syncConflicts ?? {}], [{}, {}]);
  }
});

test('a server refusing everything stops the queue instead of holding the day’s work', async () => {
  const d = device(Array.from({ length: 40 }, (_, i) => customer(`c${i}`)));
  d.server.answer = () => refuse('P0001', 'column x does not exist');
  await assert.rejects(d.sync(), /Sync paused/);
  assert.ok(d.server.tried.length <= 5, `${d.server.tried.length} tried`);
  // Hours later it is still broken: at most one change is given up for review, not all of them.
  for (let i = 1; i <= 6; i++) {
    d.at.now = new Date(Date.parse('2026-12-27T10:00:00Z') + i * 600000);
    await d.sync().catch(() => {});
  }
  assert.ok(Object.keys(d.state.syncConflicts ?? {}).length <= 1);
  assert.equal(d.state.pending.length, 40);
});

/** Sync every 10 minutes for this many hours, whatever happens. */
async function hours(d, count, from = '2026-12-27T10:00:00Z') {
  for (let i = 0; i <= count * 6; i++) {
    d.at.now = new Date(Date.parse(from) + i * 600000);
    await d.sync().catch(() => {});
  }
}
const heldIds = (d) => Object.keys(d.state.syncConflicts ?? {}).sort();

test('several refused changes reach review even when nothing else is ever accepted', async () => {
  // With different answers, with one same answer, and with data the server can never take.
  for (const answer of [
    (e) => refuse('P0001', e.id === 'make-a' ? 'Phone number is not valid' : 'Name is required'),
    () => refuse('P0001', 'Phone number is not valid'),
    () => refuse('23514', 'violates check constraint'),
  ]) {
    const d = device([customer('a'), edit('a'), customer('b')]);
    d.server.answer = answer;
    await hours(d, 1);
    assert.deepEqual(heldIds(d), [], 'Not while it could still be the server');
    await hours(d, 3);
    assert.deepEqual(heldIds(d), ['make-a', 'make-b']);
    assert.equal(d.server.uploads.length, 2, 'Each is sent for review once');
    assert.equal(d.server.tried.includes('edit-a'), false);
    assert.equal(d.state.pending.length, 3, 'Nothing is lost');
  }
});

test('many refused changes with different answers reach review too', async () => {
  const d = device(Array.from({ length: 12 }, (_, i) => customer(`c${i}`)));
  d.server.answer = (e) =>
    refuse('P0001', Number(e.id.slice(6)) % 2 ? 'Phone is not valid' : 'Name is empty');
  await hours(d, 4);
  assert.equal(heldIds(d).length, 12);
});

test('a change accepted since the first refusal is proof enough, even in an earlier sync', async () => {
  const d = device([customer('a'), customer('b')]);
  d.server.answer = (e) => (e.id === 'make-ok' ? null : refuse('P0001'));
  await d.sync();
  d.at.now = new Date('2026-12-27T10:05:00Z');
  d.state.pending.push(customer('ok'));
  await d.sync();
  await hours(d, 0.7);
  assert.deepEqual(heldIds(d), ['make-a', 'make-b']);
});

test('a long server failure holds nothing for a day, and all of it goes once the server is back', async () => {
  const d = device(Array.from({ length: 40 }, (_, i) => customer(`c${i}`)));
  d.server.answer = (e) => refuse('P0001', `Could not save "${e.data.name}": column x does not exist`);
  await hours(d, 20);
  assert.deepEqual([heldIds(d), d.server.uploads], [[], []]);
  d.server.answer = () => null;
  await d.sync();
  assert.deepEqual([d.server.got.length, d.state.pending], [40, []]);
});

test('a hold the server will not take for review stays here and does not stop the rest', async () => {
  const d = device([customer('bad'), customer('ok')]);
  d.server.answer = (e) => (e.id === 'make-bad' ? refuse('PT409') : null);
  d.server.upload = () =>
    refuse('P0001', 'The pending conflict inbox is full. Ask a supervisor to review it.');
  await d.sync();
  assert.deepEqual(d.server.got, ['make-ok']);
  assert.ok(d.state.syncConflicts['make-bad']);
  // But with no connection the hold is not taken as sent.
  const off = device([customer('bad'), customer('ok')]);
  off.server.answer = () => refuse('PT409');
  off.server.upload = () => ({ code: '', message: 'Failed to fetch' });
  await assert.rejects(off.sync(), /remote review/);
});

test('work saved while sending is kept, and a waiting change survives a download', async () => {
  const d = device([customer('bad'), customer('ok')]);
  d.server.answer = (e) => (e.id === 'make-bad' ? refuse('P0001') : null);
  await d.sync();
  d.state.pending.push(customer('new'));
  // The download replaces the copy; the waiting customer is still shown on this device.
  const local = { ...d.state, ledger: { ...d.state.ledger, customers: [{ id: 'bad', name: 'bad' }] } };
  const shown = projectPending({ ...emptyLedger(), customers: [{ id: 'ok', name: 'ok' }] }, local);
  assert.deepEqual(shown.customers.map((c) => c.id).sort(), ['bad', 'new', 'ok']);
  await d.sync();
  assert.deepEqual(d.server.got, ['make-ok', 'make-new']);
});
