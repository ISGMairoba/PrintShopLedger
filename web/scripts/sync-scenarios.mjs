// Several devices at once against a real database (run after scripts/sql-tests.mjs, which builds it).
// Each device is the app's own code: it works out sales offline on its copy, then sends them with
// sync-send.mjs through real, simultaneous connections as the signed-in person.
//   node scripts/sync-scenarios.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { applyCheckout, prepareCheckout, walletBalance } from '../src/checkout.mjs';
import { jobBalance } from '../src/domain.mjs';
import { downloadCache } from '../src/download-cache.mjs';
import { readLedger } from '../src/ledger-download.mjs';
import { normalizeLedger } from '../src/materials.mjs';
import { setLocalBranch } from '../src/branches.mjs';
import { sendPending } from '../src/sync-send.mjs';

const db = process.env.PSL_TEST_DB || 'psl_test';
const text = (value) => `$q$${value}$q$`;

/** Run SQL in its own connection. Resolves to { data } (the last line as JSON) or { error }. */
function connect(sql) {
  return new Promise((resolve, reject) => {
    const child = spawn('psql', [
      '-X',
      '-q',
      '-At',
      '-v',
      'ON_ERROR_STOP=1',
      '-v',
      'VERBOSITY=verbose',
      '-d',
      db,
    ]);
    let out = '',
      err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        const last = out.trim().split('\n').at(-1);
        return resolve({ data: last ? JSON.parse(last) : null });
      }
      const [, codeName, message] = /ERROR:\s+([0-9A-Z]{5}): (.*)/.exec(err) ?? [];
      if (!codeName) return reject(Error(err));
      resolve({ error: { code: codeName, message } });
    });
    child.stdin.end(sql);
  });
}
async function admin(sql) {
  const { data, error } = await connect(`set session_replication_role = replica;\n${sql}`);
  if (error) throw Error(`${error.code}: ${error.message}\n${sql.slice(0, 300)}`);
  return data;
}
/** A server call as the app makes it: the API role, the person, their branch. */
const call = (person, branch, expression, headers = {}) =>
  connect(`begin;
select set_config('request.jwt.claim.sub', '${person}', true) \\g /dev/null
select set_config('request.headers', ${text(JSON.stringify({ 'x-psl-branch': branch, 'x-psl-costs': '1', ...headers }))}, true) \\g /dev/null
set local role authenticated;
select to_jsonb(${expression});
commit;`);

const uuid = () => crypto.randomUUID();
const [owner, ada, bola, zara, customer, paper, printing] = Array.from({ length: 7 }, uuid);
let shop = '';
const ZOO = 'b-zoo0001';

/** The part of the Supabase client readLedger uses. */
const client = (person, seen = () => {}) => ({
  rpc(_name, args) {
    const headers = {};
    const request = {
      setHeader: (k, v) => ((headers[k] = v), request),
      abortSignal: async () => {
        await seen(headers);
        const slim = `public.get_ledger_changes('${args.p_shop}', ${args.p_since === null ? 'null' : `'${args.p_since}'`}, true)`;
        return call(person, headers['x-psl-branch'], slim, headers);
      },
    };
    return request;
  },
});

/** One person's app on one device, at one branch. */
function device(person, branch) {
  let state = { ledger: null, pending: [], syncConflicts: {} };
  const d = {
    get state() {
      return state;
    },
    async download(cache = null, seen) {
      const data = await readLedger(client(person, seen), shop, branch, undefined, cache);
      state = { ...state, ledger: normalizeLedger(data.ledger), cursor: data.cursor };
      return state.ledger;
    },
    /** A sale worked out offline on this device's copy. */
    sell(quantity, cash, extra = {}) {
      setLocalBranch(branch);
      const lines = quantity
        ? [
            {
              id: uuid(),
              serviceId: printing,
              description: 'Print',
              quantity,
              source: 'WhatsApp',
              sourceNote: '',
            },
          ]
        : [];
      const event = prepareCheckout(
        state.ledger,
        {
          customerId: customer,
          lines,
          cashReceived: cash,
          useWallet: true,
          method: 'Cash',
          paidOn: new Date().toISOString().slice(0, 10),
          reference: '',
          ...extra,
        },
        { id: person, label: 'Staff' },
        uuid(),
        new Date().toISOString(),
      );
      state = { ...state, ledger: applyCheckout(state.ledger, event), pending: [...state.pending, event] };
      return event;
    },
    sync: () =>
      sendPending({
        read: async () => state,
        mutate: async (fn) => (state = fn(state)),
        check: async () => {},
        send: async (event) =>
          (
            await call(
              person,
              branch,
              `(select 1 from (select test.checkout('${shop}', ${text(JSON.stringify(event))}::jsonb)) x)`,
            )
          ).error ?? null,
        // Reviews are kept on the device here.
        upload: async () => null,
      }),
  };
  return d;
}

const owed = (d, id) =>
  jobBalance(
    d.state.ledger,
    d.state.ledger.jobs.find((j) => j.id === id),
  ).outstanding;
/** What a device still keeps, and why. */
const reasons = (d) =>
  d.state.pending.map(
    (e) => d.state.syncConflicts[e.id] ?? d.state.syncRefusals?.[e.id]?.message ?? 'not sent yet',
  );

/** Where a cost (every one has 8765 in it) is left in a copy; '' when nowhere. */
const costIn = (value) =>
  /.{0,60}8765.{0,20}/.exec(
    JSON.stringify(value).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d{4}-\d\d-\d\dT[\d:.]+/g, 'x'),
  )?.[0] ?? '';

const total = (sql) => admin(`select to_jsonb((${sql}));`);
const stockAt = (branch) =>
  total(
    branch === 'main'
      ? `select available from public.materials where id = '${paper}'`
      : `select available from public.location_stock where location_id = '${branch}' and material_id = '${paper}'`,
  );
const wallet = () =>
  total(
    `select coalesce(sum(wallet_added - wallet_used), 0) from public.payments where shop_id = '${shop}' and customer_id = '${customer}'`,
  );
const overpaid = () =>
  total(
    `select count(*) from public.jobs j where shop_id = '${shop}' and amount < (select coalesce(sum(amount), 0) from public.payment_allocations a where a.job_id = j.id)`,
  );

/** The server's figures and a fresh copy agree, on every device's branch. */
async function agree(...devices) {
  assert.equal(await overpaid(), 0, 'An order was paid more than its amount');
  for (const d of devices) await d.download();
}

let passed = 0;
async function scenario(name, run) {
  await run();
  passed++;
  console.log(`ok   ${name}`);
}

// ---- The business: two branches, 100 sheets at each, one customer both serve.
{
  const { data, error } =
    await connect(`select set_config('request.jwt.claim.sub', '${owner}', false) \\g /dev/null
select to_jsonb(test.new_shop('Several devices ' || '${owner}'));`);
  if (error) throw Error(error.message);
  shop = data;
  const audit = `'${owner}', 'Owner', '${owner}', 'Owner', gen_random_uuid()`;
  await admin(`
select test.add_member('${shop}', '${ada}', 'admin') \\g /dev/null
select test.add_member('${shop}', '${bola}', 'cashier') \\g /dev/null
select test.add_member('${shop}', '${zara}', 'cashier') \\g /dev/null
insert into public.business_settings(shop_id, modified_by, settings) values ('${shop}', '${owner}', ${text(
    JSON.stringify({
      branches: [
        { id: 'main', name: 'Main' },
        { id: ZOO, name: 'Zoo' },
      ],
      branchAccess: { [ada]: ['main'], [bola]: ['main'], [zara]: [ZOO] },
      pricing: { enabled: false, templates: [], auditRanks: [2, 3] },
    }),
  )}) on conflict (shop_id) do update set settings = public.business_settings.settings || excluded.settings;
insert into public.customers(id, shop_id, name, phone, address, credit_limit, created_at) values ('${customer}', '${shop}', 'Shared customer', '0803', 'Road', 100000000, now());
insert into public.materials(id, shop_id, name, measurement_unit, available, cost_price, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
  values ('${paper}', '${shop}', 'Paper', 'sheet', 100, 87650, ${audit});
insert into public.services(id, shop_id, description, material_id, price, created_by, created_by_label, modified_by, modified_by_label, last_event_id)
  values ('${printing}', '${shop}', 'Printing', '${paper}', 10000, ${audit});
update public.business_operations_records set data = data || '{"branch":"*"}' where shop_id = '${shop}' and collection = 'moneyAccounts';
insert into public.location_stock(shop_id, location_id, material_id, available) values ('${shop}', '${ZOO}', '${paper}', 100);
select 'null'::jsonb;`);
}

await scenario('two branches sell at the same moment: both are saved, each takes its own stock', async () => {
  const main = device(ada, 'main'),
    zoo = device(zara, ZOO);
  await Promise.all([main.download(), zoo.download()]);
  const a = main.sell(8, 80000),
    b = zoo.sell(30, 300000);
  await Promise.all([main.sync(), zoo.sync()]);
  assert.deepEqual([main, zoo].map(reasons), [[], []]);
  assert.deepEqual([await stockAt('main'), await stockAt(ZOO)], [92, 70]);
  await agree(main, zoo);
  const has = (d, event) => d.state.ledger.checkouts.some((c) => c.id === event.id);
  assert.deepEqual([has(main, a), has(main, b), has(zoo, a), has(zoo, b)], [true, false, false, true]);
});

await scenario(
  'two devices at one branch, both offline, take payment for the same order: one is kept, one goes to review',
  async () => {
    const first = device(ada, 'main'),
      second = device(bola, 'main');
    await first.download();
    const order = first.sell(5, 0);
    await first.sync();
    await Promise.all([first.download(), second.download()]);
    const jobId = order.data.jobs[0].id;
    assert.equal(owed(second, jobId), 50000);
    first.sell(0, 50000);
    second.sell(0, 50000);
    await Promise.all([first.sync(), second.sync()]);
    const held = [first, second].map((d) => Object.keys(d.state.syncConflicts).length);
    assert.deepEqual([...held].sort(), [0, 1], 'Exactly one payment waits for review');
    const waiting = held[0] ? first : second;
    assert.equal(waiting.state.pending.length, 1, 'It is kept on its device');
    await agree(first, second);
    assert.deepEqual(
      [first, second].map((d) => owed(d, jobId)),
      [0, 0],
    );
  },
);

await scenario('the same wallet credit used on two devices at once is spent once', async () => {
  const first = device(ada, 'main'),
    second = device(bola, 'main');
  await first.download();
  first.sell(1, 40000); // 30,000 more than the price: kept as credit
  await first.sync();
  assert.equal(await wallet(), 30000);
  await Promise.all([first.download(), second.download()]);
  first.sell(3, 0);
  second.sell(3, 0);
  assert.deepEqual(
    [first, second].map((d) => walletBalance(d.state.ledger, customer)),
    [0, 0],
  );
  await Promise.all([first.sync(), second.sync()]);
  assert.equal([first, second].filter((d) => Object.keys(d.state.syncConflicts).length).length, 1);
  assert.equal(await wallet(), 0, 'Never below zero');
  await agree(first, second);
});

await scenario(
  'a reply lost on the way: the same sale sent again, at the same moment, is saved once',
  async () => {
    const d = device(ada, 'main');
    await d.download();
    const before = await stockAt('main');
    const event = d.sell(2, 20000);
    const send = () =>
      call(
        ada,
        'main',
        `(select 1 from (select test.checkout('${shop}', ${text(JSON.stringify(event))}::jsonb)) x)`,
      );
    const replies = await Promise.all([send(), send(), send()]);
    assert.deepEqual(
      replies.map((r) => r.error ?? null),
      [null, null, null],
    );
    await d.sync();
    assert.equal(await stockAt('main'), before - 2);
    assert.equal(
      await total(
        `select count(*) from public.jobs where shop_id = '${shop}' and id = '${event.data.jobs[0].id}'`,
      ),
      1,
    );
  },
);

await scenario(
  'a busy hour: 12 sales from three people at two branches at once, none lost and none doubled',
  async () => {
    const people = [
      [ada, 'main'],
      [bola, 'main'],
      [zara, ZOO],
    ];
    const before = [await stockAt('main'), await stockAt(ZOO)];
    const sales = [];
    // Each round every device downloads, sells offline and sends together. One that met another's sale to
    // the same customer keeps it for review.
    for (let round = 0; round < 4; round++) {
      const devices = people.map(([person, branch]) => device(person, branch));
      await Promise.all(devices.map((d) => d.download()));
      const events = devices.map((d) => d.sell(1, 10000));
      await Promise.all(devices.map((d) => d.sync()));
      devices.forEach((d, i) =>
        sales.push({
          event: events[i],
          branch: people[i][1],
          held: Object.keys(d.state.syncConflicts).length > 0,
          waiting: d.state.pending.length,
        }),
      );
    }
    for (const s of sales) {
      const saved = await total(`select count(*) from public.checkout_records where id = '${s.event.id}'`);
      assert.deepEqual([saved, s.waiting], s.held ? [0, 1] : [1, 0], 'Saved once, or kept on its device');
    }
    const sold = (branch) => sales.filter((s) => !s.held && s.branch === branch).length;
    assert.deepEqual(
      [await stockAt('main'), await stockAt(ZOO)],
      [before[0] - sold('main'), before[1] - sold(ZOO)],
    );
    assert.equal(sold(ZOO), 4, 'The other branch is never in the way');
    await agree(device(ada, 'main'), device(zara, ZOO));
  },
);

await scenario(
  'a download cut off again and again finishes with exactly what a fresh one gives',
  async () => {
    await admin(`insert into public.jobs(id, shop_id, customer_id, service, description, amount, created_at, metadata)
    select gen_random_uuid(), '${shop}', '${customer}', 'Old', 'Old order ' || i, 100, now() - (i || ' minutes')::interval, '{"costRates":{"service":87651}}' from generate_series(1, 1300) i;
    select 'null'::jsonb;`);
    const kept = new Map();
    const cache = () =>
      downloadCache(
        {
          get: async (k) => kept.get(k),
          put: async (k, v) => void kept.set(k, structuredClone(v)),
          clear: async () => kept.clear(),
        },
        'main',
      );
    const d = device(ada, 'main');
    let asked = 0,
      cuts = 0;
    for (let attempt = 1; ; attempt++) {
      let left = 3;
      try {
        await d.download(cache(), async () => {
          asked++;
          if (--left < 0) throw Error('Connection lost');
        });
        break;
      } catch (error) {
        assert.match(error.message, /Connection lost/);
        assert.equal(d.state.ledger, null, 'Nothing half-finished is ever used');
        cuts++;
        // Someone else goes on selling meanwhile.
        const other = device(zara, ZOO);
        await other.download();
        if (cuts === 1) {
          const mine = device(bola, 'main');
          await mine.download();
          mine.sell(1, 10000);
          await mine.sync();
        }
      }
      assert.ok(attempt < 8, 'It never finished');
    }
    assert.ok(cuts > 0 && kept.size === 0);
    const fresh = device(ada, 'main');
    await fresh.download();
    assert.ok(fresh.state.ledger.jobs.length > 1300);
    const plain = (l) =>
      Object.fromEntries(
        Object.entries(l).map(([k, v]) => [
          k,
          Array.isArray(v) ? [...v].sort((a, b) => String(a.id).localeCompare(String(b.id))) : v,
        ]),
      );
    assert.deepEqual(plain(d.state.ledger), plain(fresh.state.ledger));
    console.log(`     (${cuts} cuts, ${asked} requests)`);
  },
);

await scenario(
  'the permission is taken away in the middle of a download: no cost from the pages already here stays',
  async () => {
    const kept = new Map();
    const cache = () =>
      downloadCache(
        {
          get: async (k) => kept.get(k),
          put: async (k, v) => void kept.set(k, structuredClone(v)),
          clear: async () => kept.clear(),
        },
        'main',
      );
    const d = device(ada, 'main');
    await admin(`insert into private.hidden_costs(shop_id) values ('${shop}'); select 'null'::jsonb;`);
    let left = 5;
    await assert.rejects(
      d.download(cache(), async () => {
        if (--left < 0) throw Error('Connection lost');
      }),
      /Connection lost/,
    );
    assert.notEqual(costIn([...kept.values()]), '', 'Pages with costs are waiting on the device');
    // As a General Manager saves it: with the triggers that refresh devices.
    const { error } = await connect(`set session_replication_role = replica;
    update public.business_settings set settings = jsonb_set(settings, '{pricing,auditRanks}', '[3]') where shop_id = '${shop}';
    insert into private.ledger_resets as r (shop_id, changed) values ('${shop}', pg_current_xact_id()) on conflict (shop_id) do update set changed = excluded.changed;
    select 'null'::jsonb;`);
    assert.equal(error, undefined);
    await d.download(cache());
    assert.equal(costIn(d.state.ledger), '');
    assert.equal(costIn([...kept.values()]), '');
    assert.ok(d.state.ledger.jobs.length > 1300);
    // And they go on selling from that copy.
    const event = d.sell(1, 10000);
    await d.sync();
    assert.equal(await total(`select count(*) from public.checkout_records where id = '${event.id}'`), 1);
  },
);

console.log(`${passed} sync scenarios passed.`);
