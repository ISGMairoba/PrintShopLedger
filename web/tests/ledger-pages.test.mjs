import test from 'node:test';
import assert from 'node:assert/strict';
import { assembleLedger, readLedger } from '../src/ledger-download.mjs';
import { downloadCache } from '../src/download-cache.mjs';

const core = { customers: [], services: [], materials: [] };
const empty = { ...core, jobs: [], payments: [], checkouts: [], materialHistory: [] };
function server(cursor, requests, fail) {
  return (part, since, page) => {
    requests.push([part, since, page]);
    if (part === 'core') return { part, cursor, ledger: core };
    if (!part) return { cursor, full: false, ledger: { ...empty, jobs: [{ id: 'new', version: 2 }] } };
    if (page === fail) throw Error('Interrupted');
    const next = part === 'jobs' && page === 'start' ? 'earlier' : null;
    return { part, cursor, page, next, ledger: { [part]: [{ id: next ? 'new' : 'old' }] } };
  };
}
function disk() {
  const data = new Map();
  return {
    data,
    get: (key) => data.get(key),
    put: (key, value) => data.set(key, structuredClone(value)),
    clear: () => data.clear(),
  };
}

test('restart validates access first, skips staged pages, catches up from the original cursor', async () => {
  const store = disk(),
    first = [],
    second = [];
  await assert.rejects(
    assembleLedger(server('12', first, 'earlier'), downloadCache(store, 'main')),
    /Interrupted/,
  );
  assert.deepEqual(
    first.map((r) => r[0]),
    ['core', 'jobs', 'payments', 'checkouts', 'materialHistory', 'jobs'],
  );
  const progress = [];
  const result = await assembleLedger(server('15', second), downloadCache(store, 'main'), (n) =>
    progress.push(n),
  );
  assert.deepEqual(
    second.map((r) => r[0]),
    ['core', 'jobs', null],
  );
  assert.equal(second.at(-1)[1], '12');
  assert.deepEqual(result.ledger.jobs, [{ id: 'old' }, { id: 'new', version: 2 }]);
  assert.equal(store.data.size, 0);
  assert.equal(progress.at(-1), 5);
});
test('never consumes another branch, expired, damaged or unauthorized pages', async () => {
  for (const scenario of ['branch', 'expired', 'damaged', 'revoked']) {
    const store = disk(),
      requests = [];
    await assert.rejects(assembleLedger(server('12', [], 'earlier'), downloadCache(store, 'main', 0)));
    if (scenario === 'damaged') store.data.get('jobs:start').reply.ledger.jobs = [];
    if (scenario === 'revoked') {
      await assert.rejects(
        assembleLedger(
          () => {
            throw Error('Access denied');
          },
          downloadCache(store, 'main', 1),
        ),
        /Access denied/,
      );
      continue;
    }
    await assembleLedger(
      server('15', requests),
      downloadCache(store, scenario === 'branch' ? 'other' : 'main', scenario === 'expired' ? 86400000 : 1),
    );
    assert.deepEqual(requests[1], ['jobs', null, 'start']);
  }
});
test('quota failure still allows a complete copy and looping pages fail closed', async () => {
  const store = disk();
  store.put = () => {
    throw Error('quota');
  };
  assert.equal((await assembleLedger(server('10', []), downloadCache(store, 'main'))).ledger.jobs.length, 2);
  const read = server('10', []);
  await assert.rejects(
    assembleLedger((part, since, page) =>
      part === 'jobs' ? { ...read(part, since, page), next: page } : read(part, since, page),
    ),
    /Incomplete/,
  );
});
test('the branch header stays pinned across all pages and the catch-up', async () => {
  const calls = [];
  const mock = {
    rpc(name, params) {
      assert.equal(name, 'get_ledger_changes');
      const headers = {};
      return {
        setHeader(k, v) {
          headers[k] = v;
        },
        abortSignal() {
          assert.equal(headers['x-psl-branch'], 'studio');
          return {
            data: server('10', calls)(headers['x-psl-part'] ?? null, params.p_since, headers['x-psl-page']),
          };
        },
      };
    },
  };
  await readLedger(mock, 'shop', 'studio');
  assert.equal(calls[1][2], 'start');
  assert.equal(calls[5][2], 'earlier');
  assert.equal(calls.at(-1)[1], '10');
});
