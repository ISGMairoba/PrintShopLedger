// One change the server refuses waits by itself: work saved after it still syncs (audit S1).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { defaultBranding } from '../src/business-branding.mjs';
import { emptyLedger } from '../src/domain.mjs';
const port = 4234;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
setTimeout(() => {
  console.error('Refused sync check timed out');
  process.exit(1);
}, 120000).unref();
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}`)).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await chromium.launch({ headless: true });
  const id = '11111111-1111-4111-8111-111111111111',
    shop = '22222222-2222-4222-8222-222222222222',
    now = new Date().toISOString();
  const token = [
    { alg: 'HS256', typ: 'JWT' },
    { sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 },
    'c2lnbmF0dXJl',
  ]
    .map((x) => (typeof x === 'string' ? x : Buffer.from(JSON.stringify(x)).toString('base64url')))
    .join('.');
  const user = {
    id,
    aud: 'authenticated',
    role: 'authenticated',
    email: 'shop@example.invalid',
    user_metadata: {},
    app_metadata: { provider: 'email' },
    created_at: now,
  };
  const settings = {
    ...defaultBranding(),
    businessName: 'Mairoba Studios',
  };
  const problems = [];
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  const sent = [];
  const accepted = [];
  const saved = [];
  let refuse = true;
  let demoted = false;
  let rejectSwitch = false;
  const handler = async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/rest/'))
      sent.push([path.split('/').pop(), route.request().headers()['x-psl-branch'] ?? null]);
    if (
      rejectSwitch &&
      path.endsWith('/get_ledger_changes') &&
      route.request().headers()['x-psl-branch'] === 'main'
    ) {
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Branch unavailable' }),
      });
    }
    let result = {};
    if (path.endsWith('/apply_customer_event')) {
      const { data } = route.request().postDataJSON().p_event;
      if (refuse && data.name === 'Refused Rabi')
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'P0001', message: 'Phone number is not valid' }),
        });
      if (demoted)
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ code: '42501', message: 'Only Admins and above add customers.' }),
        });
      accepted.push(data.name);
      saved.push({ ...data, archived: false, version: 1, createdAt: now });
      return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
    }
    if (path === '/auth/v1/token')
      result = { access_token: token, token_type: 'bearer', expires_in: 3600, refresh_token: 'r', user };
    else if (path === '/auth/v1/user') result = user;
    else if (path === '/auth/v1/logout') result = {};
    else if (path.endsWith('/list_business_shops')) result = [{ id: shop, name: 'Mairoba Studios' }];
    else if (path.endsWith('/list_my_shops'))
      result = [
        {
          id: shop,
          name: 'Mairoba Studios',
          userId: id,
          role: 'manager',
          rank: 3,
          accessLevel: 3,
          username: 'manager',
          staffName: 'Test User',
        },
      ];
    else if (path.endsWith('/business_settings')) {
      // A slow settings response must not start downloading Main before the choice.
      await delay(350);
      result = [{ settings, version: 1 }];
    } else if (path.endsWith('/get_ledger_changes'))
      result = {
        cursor: '1',
        full: true,
        ledger: {
          ...emptyLedger(),
          // What a cost looks like before and after this person may no longer see it.
          materials: [
            {
              id: 'aaaaaaaa-0000-4000-8000-000000000001',
              name: 'Art card',
              measurementUnit: 'pcs',
              available: 20,
              minimumStock: 0,
              requireSize: false,
              archived: false,
              version: 1,
              createdAt: now,
              ...(demoted ? {} : { costPrice: 98765 }),
            },
          ],
          customers: [
            ...saved,
            {
              id: 'c1',
              name: 'Ada',
              phone: '08031234567',
              address: '',
              creditLimit: 0,
              archived: false,
              version: 1,
              createdAt: now,
            },
          ],
          // The owner's device receives both branches; this staff device shows its own.
          jobs: [
            {
              id: 'j-main',
              customerId: 'c1',
              service: 'Print',
              description: 'Kano job',
              amount: 1000,
              createdAt: now,
              productionStatus: 'Added',
              version: 1,
            },
            {
              id: 'j-zoo',
              customerId: 'c1',
              service: 'Print',
              description: 'Zoo job',
              amount: 2000,
              createdAt: now,
              productionStatus: 'Added',
              version: 1,
              branchId: 'b-zoo0000001',
            },
          ],
        },
      };
    else if (path.endsWith('/my_subscription')) result = { state: 'none' };
    else if (path.endsWith('/get_notices')) result = [];
    else if (path.endsWith('/my_pin')) result = null;
    else if (
      path.endsWith('/my_page_limits') ||
      path.endsWith('/customer_phone_elsewhere') ||
      path.endsWith('/list_correction_requests')
    )
      result = null;
    else if (path.endsWith('/report_device')) result = { signOut: false, deviceLimit: 0 };
    else if (path.endsWith('/report_problems')) result = null;
    else throw Error('Unexpected request: ' + path);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) });
  };
  await context.route('https://*.supabase.co/**', handler);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install({ time: new Date() });
  await page.goto(`http://127.0.0.1:${port}`);
  await page.getByLabel('Business email', { exact: true }).fill('shop@example.invalid');
  await page.getByLabel('Business password', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const menu = page.getByRole('navigation', { name: 'Main' });
  await menu.getByRole('button', { name: 'Customers', exact: true }).click();
  // Three customers added with no connection.
  await context.setOffline(true);
  for (const [name, phone] of [
    ['Refused Rabi', '08031110001'],
    ['Good Garba', '08031110002'],
    ['Good Gana', '08031110003'],
  ]) {
    await page.getByRole('button', { name: 'Add customer', exact: true }).first().click();
    const d = page.getByRole('dialog', { name: 'Add customer' });
    await d.getByLabel('Full name').fill(name);
    await d.getByLabel('Phone number').fill(phone);
    await d.getByRole('button', { name: 'Save customer', exact: true }).click();
    await d.waitFor({ state: 'detached' });
  }
  assert.deepEqual(accepted, []);
  await context.setOffline(false);
  // The first is refused: the two behind it are still sent, and the page says what is waiting.
  await page.getByText('1 change has not been accepted yet: Phone number is not valid').waitFor();
  assert.deepEqual(accepted, ['Good Garba', 'Good Gana']);
  for (const [width, height] of [
    [1280, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    await page.screenshot({ path: `/tmp/sync-refused-${width}.png` });
  }
  // It survives a reload, and goes once the server takes it. Nothing is sent twice.
  await page.reload();
  await page.getByText('1 change has not been accepted yet', { exact: false }).waitFor();
  refuse = false;
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await page
    .getByText('1 change has not been accepted yet', { exact: false })
    .waitFor({ state: 'detached', timeout: 40000 });
  assert.deepEqual(accepted, ['Good Garba', 'Good Gana', 'Refused Rabi']);
  // Demoted with work waiting: the work is refused and kept, and the copy still loses what they may no
  // longer see.
  const holds = (text) =>
    page.evaluate(
      (wanted) =>
        new Promise((resolve) => {
          const open = indexedDB.open('printshopledger-v1', 1);
          open.onsuccess = () => {
            const all = open.result.transaction('ledgers').objectStore('ledgers').getAll();
            all.onsuccess = () => {
              open.result.close();
              resolve(JSON.stringify(all.result).includes(wanted));
            };
          };
        }),
      text,
    );
  assert.equal(await holds('98765'), true);
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Add customer', exact: true }).first().click();
  const last = page.getByRole('dialog', { name: 'Add customer' });
  await last.getByLabel('Full name').fill('Waiting Wasiu');
  await last.getByLabel('Phone number').fill('08031110004');
  await last.getByRole('button', { name: 'Save customer', exact: true }).click();
  await last.waitFor({ state: 'detached' });
  demoted = true;
  await page.clock.fastForward(11 * 60_000);
  await context.setOffline(false);
  for (let i = 0; i < 60 && (await holds('98765')); i++) {
    if (i % 10 === 0) await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.clock.runFor(1000);
    await delay(100);
  }
  assert.equal(await holds('98765'), false, 'The old copy stayed because its work was refused');
  assert.equal(await holds('Waiting Wasiu'), true, 'The waiting work is kept');
  await page
    .getByText(/Only Admins and above add customers/)
    .first()
    .waitFor();
  assert.deepEqual(errors, []);
  console.log('Refused sync passed');
} catch (error) {
  if (browser)
    for (const context of browser.contexts())
      for (const page of context.pages())
        await page.screenshot({ path: '/tmp/sync-refused-failure.png', fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
