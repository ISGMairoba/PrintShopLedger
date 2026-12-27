// Shared devices: the copy of someone who signed out is cleared as soon as nothing on it exists only on
// this device; on someone's own device it is kept for the time they chose (src/device-cleanup.mjs).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { defaultBranding } from '../src/business-branding.mjs';
import { emptyLedger } from '../src/domain.mjs';

const port = 4236;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
setTimeout(() => {
  console.error('Device cleanup check timed out');
  process.exit(1);
}, 240000).unref();
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}`)).ok) break;
    } catch {}
    await delay(100);
  }
  const shop = '22222222-2222-4222-8222-222222222222',
    now = new Date().toISOString();
  const people = {
    ada: {
      id: '11111111-1111-4111-8111-111111111111',
      username: 'owner',
      staffName: 'Ada Owner',
      role: 'developer',
      rank: 5,
    },
    tunde: {
      id: '33333333-3333-4333-8333-333333333333',
      username: 'tunde',
      staffName: 'Tunde Bello',
      role: 'cashier',
      rank: 1,
    },
  };
  const token = (id) =>
    [
      { alg: 'HS256', typ: 'JWT' },
      { sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 36000 },
      'c2lnbmF0dXJl',
    ]
      .map((x) => (typeof x === 'string' ? x : Buffer.from(JSON.stringify(x)).toString('base64url')))
      .join('.');
  const user = (id) => ({
    id,
    aud: 'authenticated',
    role: 'authenticated',
    email: `${id}@example.invalid`,
    user_metadata: {},
    app_metadata: { provider: 'email' },
    created_at: now,
  });
  const sessionFor = (person) => ({
    access_token: token(person.id),
    token_type: 'bearer',
    expires_in: 36000,
    refresh_token: `r-${person.username}`,
    user: user(person.id),
  });
  const design = {
    id: 'bbbbbbbb-0000-4000-8000-000000000001',
    description: 'Design',
    materialId: null,
    price: 1000000,
    archived: false,
    version: 1,
    createdAt: now,
  };
  const base = defaultBranding();
  const settings = {
    ...base,
    businessName: 'Mairoba Studios',
    security: { ...base.security, autoLockMinutes: 0, rememberPeople: false },
  };
  const whose = (request) => {
    const bearer = request.headers().authorization?.replace('Bearer ', '') ?? '';
    try {
      const sub = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url').toString()).sub;
      return Object.values(people).find((p) => p.id === sub);
    } catch {
      return undefined;
    }
  };

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  await context.route('https://*.supabase.co/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const me = whose(request);
    let result = {};
    if (path === '/auth/v1/token') {
      const body = request.postDataJSON() ?? {};
      const back = Object.values(people).find((p) => body.refresh_token === `r-${p.username}`);
      result = sessionFor(back ?? people.ada);
    } else if (path === '/auth/v1/user') result = user((me ?? people.ada).id);
    else if (path === '/auth/v1/logout') result = {};
    else if (path.endsWith('/functions/v1/staff-login')) result = sessionFor(people.tunde);
    else if (path.endsWith('/list_business_shops')) result = [{ id: shop, name: 'Mairoba Studios' }];
    else if (path.endsWith('/list_my_shops'))
      result = me
        ? [
            {
              id: shop,
              name: 'Mairoba Studios',
              userId: me.id,
              role: me.role,
              rank: me.rank,
              accessLevel: me.rank,
              username: me.username,
              staffName: me.staffName,
            },
          ]
        : [];
    else if (path.endsWith('/business_settings')) result = [{ settings, version: 1 }];
    else if (path.endsWith('/get_ledger_changes'))
      result = { cursor: '1', full: true, ledger: { ...emptyLedger(), services: [design] } };
    else if (path.endsWith('/my_pin')) result = null;
    else if (path.endsWith('/my_subscription')) result = { state: 'none' };
    else if (path.endsWith('/get_notices')) result = [];
    else if (path.endsWith('/report_device')) result = { signOut: false };
    else result = null;
    try {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) });
    } catch {}
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install({ time: new Date() });
  await page.goto(`http://127.0.0.1:${port}`);
  await page.getByLabel('Business email', { exact: true }).fill('shop@example.invalid');
  await page.getByLabel('Business password', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const logout = page.getByRole('button', { name: 'Logout', exact: true });
  const nav = (name) =>
    page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
  await logout.waitFor();
  const scope = (who) => `${people[who].id}:${shop}`;
  /** Whose copies the device's database holds. */
  const copies = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const open = indexedDB.open('printshopledger-v1', 1);
          open.onsuccess = () => {
            const all = open.result.transaction('ledgers').objectStore('ledgers').getAllKeys();
            all.onsuccess = () => {
              open.result.close();
              resolve([
                ...new Set(all.result.map((k) => String(k).match(/[0-9a-f-]{36}:[0-9a-f-]{36}/)?.[0])),
              ]);
            };
          };
          open.onerror = () => resolve([]);
        }),
    );
  const until = async (who, there, message) => {
    for (let i = 0; i < 40; i++) {
      if ((await copies()).includes(scope(who)) === there) return;
      await page.clock.runFor(1000);
      await delay(50);
    }
    assert.fail(message);
  };
  const signIn = async () => {
    await page.getByLabel('Username', { exact: true }).fill('tunde');
    await page.getByLabel('Password', { exact: true }).fill('tunde-password');
    await page.getByRole('button', { name: 'Sign in user', exact: true }).click();
    await logout.waitFor();
  };
  await until('ada', true, 'Ada has no copy');

  // Ada holds a sale and signs out: nothing waits to sync, but her copy must stay.
  await nav('Counter');
  await page.getByRole('button', { name: 'Add job', exact: true }).click();
  const sale = page.getByRole('dialog', { name: 'Add job' });
  await sale.locator('.cart-line').first().getByLabel('Service', { exact: true }).click();
  await page.getByRole('option').first().click();
  await sale.getByRole('button', { name: 'Hold sale', exact: true }).click();
  await sale.waitFor({ state: 'detached' });
  await logout.click();
  await page.getByLabel('Username', { exact: true }).waitFor();
  await page.clock.runFor(5000);
  await delay(300);
  assert.ok((await copies()).includes(scope('ada')), 'A held sale was put at risk');

  // Tunde is told why, without whose it is.
  await signIn();
  await until('tunde', true, 'Tunde has no copy');
  await page.clock.runFor(5000);
  await nav('My Account');
  await page.getByText(/copy of someone who signed out is still here: held sales/).waitFor();
  assert.ok((await copies()).includes(scope('ada')));

  // Finished: Ada's copy goes by itself, not while another window uses it, and Tunde's stays.
  const other = await context.newPage();
  await other.goto(`http://127.0.0.1:${port}/robots.txt`);
  await other.evaluate(
    (name) =>
      new Promise((ready) => {
        void navigator.locks.request(name, { mode: 'shared' }, () => {
          ready();
          return new Promise((done) => (window.finish = done));
        });
      }),
    `psl-open:${scope('ada')}`,
  );
  await page.evaluate((key) => localStorage.removeItem(key), `psl-held-sales:${scope('ada')}`);
  await page.clock.runFor(3600_000 + 5000);
  await delay(300);
  assert.ok((await copies()).includes(scope('ada')), 'Cleared from under an open window');
  await other.evaluate(() => window.finish());
  await other.close();
  await until('ada', false, 'Ada’s copy was not cleared');
  assert.ok((await copies()).includes(scope('tunde')));
  assert.equal(
    await page.evaluate(
      (id) => Object.keys(localStorage).some((k) => k.includes(`branding:v1:${id}`)),
      scope('ada'),
    ),
    false,
    'Her settings copy (it holds the pricing templates) goes too',
  );

  // Tunde says it is his own phone: his copy stays after signing out, for the time he chose.
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const choice = page.getByLabel('When I sign out of this device');
    await choice.scrollIntoViewIfNeeded();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      'The page does not scroll sideways',
    );
    await page.screenshot({ path: `/tmp/device-cleanup-${width}.png` });
  }
  await page.getByLabel('When I sign out of this device').selectOption({ label: 'Keep it for 7 days' });
  await logout.click();
  await page.getByLabel('Username', { exact: true }).waitFor();
  // (The sign-out is noted before the days are let pass.)
  for (let i = 0; i < 100; i++) {
    if (await page.evaluate((key) => localStorage.getItem(key), `psl-signed-out:${scope('tunde')}`)) break;
    await delay(50);
  }
  await page.clock.fastForward(6 * 86400_000);
  await page.clock.runFor(5000);
  await delay(300);
  assert.ok((await copies()).includes(scope('tunde')), 'Kept for less than he chose');
  await page.clock.fastForward(2 * 86400_000);
  await page.clock.runFor(3600_000 + 5000); // (looked at once an hour)
  await until('tunde', false, 'Kept for longer than he chose');
  assert.deepEqual(errors, []);
  console.log('Device cleanup passed');
} catch (error) {
  if (browser)
    for (const context of browser.contexts())
      for (const page of context.pages()) {
        const text = await page
          .locator('body')
          .innerText()
          .catch(() => '');
        console.error('Page:', text.slice(0, 700).replace(/\s+/g, ' '));
      }
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
