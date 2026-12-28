// Clearing the copies of people who signed out: when, and what stops it (owner's decision, 27 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { splitState } from '../src/storage-core.mjs';
import { emptyLedger } from '../src/domain.mjs';
import {
  clearSignedOut,
  copyIsDue,
  keepAfter,
  onlyOnDevice,
  scopesOnDevice,
  setKeepAfter,
  signedOutKey,
} from '../src/device-cleanup.mjs';

const ADA = '11111111-1111-4111-8111-111111111111',
  TUNDE = '33333333-3333-4333-8333-333333333333',
  SHOP = '22222222-2222-4222-8222-222222222222';
const at = (person) => `${person}:${SHOP}`;

class Store {
  data = new Map();
  getItem = (k) => this.data.get(k) ?? null;
  setItem = (k, v) => void this.data.set(k, String(v));
  removeItem = (k) => void this.data.delete(k);
  key = (i) => [...this.data.keys()][i] ?? null;
  get length() {
    return this.data.size;
  }
}
const saved = (extra = {}) => ({
  ledger: { ...emptyLedger(), customers: [{ id: 'c1' }] },
  pending: [],
  cacheBranch: 'main',
  lastSynced: '2026-12-27T10:00:00Z',
  syncCursor: '12',
  ...extra,
});

/** A pretend device: a database, localStorage, remembered people and open windows. */
function device(states) {
  const db = new Map();
  const put = (scope, state) => {
    for (const [k, v] of splitState(scope, state)) db.set(k, v);
  };
  for (const [scope, state] of Object.entries(states)) put(scope, state);
  const d = {
    db,
    put,
    storage: new Store(),
    remembered: [],
    open: new Set(),
    has: (scope) => [...db.keys()].some((k) => k.includes(scope)),
    run: (current, now = Date.now()) =>
      clearSignedOut({
        scopes: async () => scopesOnDevice([...db.keys()], [...d.storage.data.keys()]),
        remembered: async () => d.remembered,
        alone: async (scope, work) => (d.open.has(scope) ? null : work()),
        clear: async (scope, mayClear) => {
          const keys = [...db.keys()].filter((k) => k.startsWith(`${scope}|`));
          const records = {
            outbox: db.get(`${scope}|outbox`),
            meta: db.get(`${scope}|meta`),
            old: db.get(scope),
            pieces: keys.length - ['outbox', 'meta'].filter((x) => db.has(`${scope}|${x}`)).length,
          };
          if (!mayClear(records)) return false;
          for (const k of [...db.keys()]) if (k.includes(scope)) db.delete(k);
          return true;
        },
        storage: d.storage,
        current,
        now,
      }),
    signOut: (scope, when = new Date().toISOString()) => d.storage.setItem(signedOutKey(scope), when),
  };
  return d;
}

test('a shared device clears a signed-out copy at once, and only that one', async () => {
  const d = device({ [at(ADA)]: saved(), [at(TUNDE)]: saved() });
  d.db.set(`download-v1:["${at(ADA)}","${SHOP}"]:jobs:1`, {});
  d.storage.setItem(`printshopledger:branding:v1:${at(ADA)}`, '{"settings":{}}');
  d.storage.setItem(`printshopledger:page-limit:v1:${at(ADA)}:main`, '[]');
  d.storage.setItem(`printshopledger:printing:v1:${at(ADA)}`, '{"printer":"XP-80"}');
  d.signOut(at(ADA));
  const { cleared, kept } = await d.run(TUNDE);
  assert.deepEqual([cleared, kept], [[at(ADA)], []]);
  assert.equal(d.has(at(ADA)), false, 'Half-finished downloads go too');
  assert.equal(d.has(at(TUNDE)), true);
  assert.deepEqual(
    [...d.storage.data.keys()].filter((k) => !k.startsWith('psl-signed-out')),
    [`printshopledger:printing:v1:${at(ADA)}`],
    'The printer choice is not business data',
  );
});

test('anything that exists only on this device keeps the copy', async () => {
  const cases = {
    unsent: [{ pending: [{ id: 'e1' }] }],
    review: [{ syncConflicts: { e1: 'Changed elsewhere' } }],
    refused: [{ syncRefusals: { e1: { count: 1 } } }, { teamRefused: [{ kind: 'team.work_recorded' }] }],
    // A record a later version of the app adds is not known to be safe.
    unknown: [{ somethingNew: { a: 1 } }],
  };
  for (const [why, states] of Object.entries(cases))
    for (const extra of states) {
      const d = device({ [at(ADA)]: saved(extra) });
      const before = structuredClone([...d.db]);
      d.signOut(at(ADA));
      const { kept } = await d.run(TUNDE);
      assert.deepEqual(kept, [{ scope: at(ADA), why: [why] }]);
      assert.deepEqual([...d.db], before, 'Nothing at all is removed');
    }
  // Nothing waiting to sync, but a held sale; and unsent work known only from its second copy.
  for (const [key, why] of [
    [`psl-held-sales:${at(ADA)}`, 'held'],
    [`printshopledger-unsynced:${at(ADA)}`, 'unsent'],
  ]) {
    const d = device({ [at(ADA)]: saved() });
    d.storage.setItem(key, '[{"id":"h1"}]');
    d.signOut(at(ADA));
    assert.deepEqual((await d.run(TUNDE)).kept, [{ scope: at(ADA), why: [why] }]);
    assert.ok(d.storage.getItem(key));
    d.storage.setItem(key, 'not json');
    assert.deepEqual((await d.run(TUNDE)).kept[0].why, ['unknown'], 'Unreadable is not empty');
  }
  // Records whose list of waiting work is missing.
  const d = device({ [at(ADA)]: saved() });
  d.db.delete(`${at(ADA)}|outbox`);
  d.signOut(at(ADA));
  assert.deepEqual((await d.run(TUNDE)).kept[0].why, ['unknown']);
  // The old single record, from before the copy was kept in pieces.
  const read = () => null;
  assert.deepEqual(onlyOnDevice({ old: { pending: [{}] } }, at(ADA), read), ['unsent']);
  assert.deepEqual(onlyOnDevice({ old: { pending: [], ledger: {} } }, at(ADA), read), []);
  assert.deepEqual(onlyOnDevice({ old: 'broken' }, at(ADA), read), ['unknown']);
});

test('work that is finished later lets the copy go', async () => {
  const d = device({ [at(ADA)]: saved({ pending: [{ id: 'e1' }] }) });
  d.signOut(at(ADA));
  assert.equal((await d.run(TUNDE)).kept.length, 1);
  d.put(at(ADA), saved());
  assert.deepEqual((await d.run(TUNDE)).cleared, [at(ADA)]);
});

test('an open window keeps the copy: it may hold a form that is not saved', async () => {
  const d = device({ [at(ADA)]: saved() });
  d.signOut(at(ADA));
  d.open.add(at(ADA));
  assert.deepEqual((await d.run(TUNDE)).kept, [{ scope: at(ADA), why: ['open'] }]);
  d.open.clear();
  assert.deepEqual((await d.run(TUNDE)).cleared, [at(ADA)]);
});

test('locked out, remembered and signed-in people are not signed out', async () => {
  const d = device({ [at(ADA)]: saved() });
  assert.deepEqual((await d.run('')).cleared, [], 'Locked without a PIN: they are expected back');
  d.remembered = [ADA];
  assert.deepEqual((await d.run(TUNDE)).cleared, [], 'A PIN switch brings them back');
  d.remembered = [];
  assert.deepEqual((await d.run(ADA)).cleared, []);
  assert.deepEqual((await d.run(TUNDE)).cleared, [at(ADA)], 'Someone else signed in');
});

test('someone’s own device keeps their copy, and nobody else’s, for the time they chose', async () => {
  const day = 86400000,
    out = Date.parse('2026-12-01T00:00:00Z');
  const d = device({ [at(ADA)]: saved(), [at(TUNDE)]: saved() });
  setKeepAfter(ADA, '7', d.storage);
  assert.equal(keepAfter(TUNDE, d.storage), 'shared');
  d.signOut(at(ADA), new Date(out).toISOString());
  d.signOut(at(TUNDE), new Date(out).toISOString());
  assert.deepEqual((await d.run('', out + 6.9 * day)).cleared, [at(TUNDE)]);
  assert.deepEqual((await d.run('', out + 7 * day)).cleared, [at(ADA)]);
  const due = (keep, days) =>
    copyIsDue({
      scope: at(ADA),
      current: TUNDE,
      remembered: [],
      signedOutAt: new Date(out).toISOString(),
      keep,
      now: out + days * day,
    });
  assert.equal(due('always', 400), false);
  assert.throws(() => setKeepAfter(ADA, '90', d.storage));
});

test('other data in the database is never taken for a copy', () => {
  assert.deepEqual(
    scopesOnDevice(['local-trial|meta', 'x', `${at(ADA)}|L|jobs|0`, 'download-v1:broken'], ['theme']),
    [at(ADA)],
  );
});
