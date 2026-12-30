// Services → Owner: the General Manager sees which branches a change affects before saving it, and the
// item's History shows it (audit H2, H3).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { defaultBranding } from '../src/business-branding.mjs';
import { emptyLedger } from '../src/domain.mjs';
const port = 4233;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
setTimeout(() => {
  console.error('Item owner check timed out');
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
    branches: [
      { id: 'main', name: 'Kano Road', address: '', phone: '', archived: false },
      { id: 'b-zoo0000001', name: 'Zoo Road', address: '5 Zoo Road', phone: '', archived: false },
      { id: 'b-gari000001', name: 'Gari', address: '', phone: '', archived: false },
      { id: 'b-old0000001', name: 'Old shop', address: '', phone: '', archived: true },
    ],
    branchAccess: { [id]: ['main', 'b-zoo0000001', 'b-gari000001'] },
  };
  const problems = [];
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  const sent = [];
  const owned = [];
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
          role: 'general_manager',
          rank: 4,
          accessLevel: 4,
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
          services: [
            {
              id: 'bbbbbbbb-0000-4000-8000-000000000001',
              description: 'Shared card',
              materialId: null,
              price: 50000,
              archived: false,
              version: 1,
              createdAt: now,
              soldAt: [],
              ownerBranch: null,
            },
          ],
          customers: [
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
              serviceId: 'bbbbbbbb-0000-4000-8000-000000000001',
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
              serviceId: 'bbbbbbbb-0000-4000-8000-000000000001',
              itemOwner: 'b-zoo0000001',
              createdAt: now,
              productionStatus: 'Added',
              version: 1,
              branchId: 'b-zoo0000001',
            },
          ],
        },
      };
    else if (path.endsWith('/set_service_owner')) {
      owned.push(route.request().postDataJSON());
      result = null;
    } else if (path.endsWith('/get_item_history'))
      result = [
        {
          type: 'owner',
          at: now,
          by: 'Test User',
          from: null,
          to: 'b-zoo0000001',
          soldBefore: ['main', 'b-zoo0000001', 'b-gari000001'],
          soldAfter: ['main', 'b-zoo0000001'],
          reason: 'Only Zoo Road makes these',
        },
      ];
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
  await page.goto(`http://127.0.0.1:${port}`);
  await page.getByLabel('Business email', { exact: true }).fill('shop@example.invalid');
  await page.getByLabel('Business password', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: /Kano Road/ }).click();
  for (const [width, height] of [
    [1280, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    if (width < 700) await page.getByRole('button', { name: /menu/i }).first().click();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Services' }).click();
    const row = page.getByRole('row').filter({ hasText: 'Shared card' });
    await row.waitFor();
    const open = async (name) => {
      // On a phone the row's other actions are in a sheet, which stays open under the window it opens.
      const sheet = page.getByRole('dialog', { name: 'More actions' });
      if (width < 700 && !(await sheet.count()))
        await row.getByRole('button', { name: 'More', exact: true }).click();
      await (width < 700 ? sheet : row).getByRole('button', { name, exact: true }).click();
    };
    await open('Owner');
    const d = page.getByRole('dialog', { name: 'Who owns Shared card?' });
    const save = d.getByRole('button', { name: 'Save', exact: true });
    const box = (name) => d.getByRole('checkbox', { name });
    await d.getByRole('radio', { name: "Zoo Road's own item" }).check();
    // Everyone who sells it keeps selling it; the owner can't be unticked.
    for (const name of [/Kano Road/, /Zoo Road/, /Gari/]) assert.equal(await box(name).isChecked(), true);
    assert.equal(await box(/Zoo Road/).isDisabled(), true);
    await d.getByText('It stays on sale at Kano Road, Zoo Road, Gari.').waitFor();
    // Unticking a branch says what it means before saving.
    await box(/Gari/).uncheck();
    await d.getByText('Stops selling at Gari.').waitFor();
    assert.equal(await save.isDisabled(), true, 'A reason is needed');
    await d.getByLabel('Reason', { exact: true }).fill('Only Zoo Road makes these');
    await page.screenshot({ path: `/tmp/item-owner-${width}.png` });
    const inside = await d.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    assert.equal(inside, true, 'The window does not scroll sideways');
    await save.click();
    await d.waitFor({ state: 'detached' });
    assert.deepEqual(owned.at(-1), {
      p_shop: shop,
      p_service: 'bbbbbbbb-0000-4000-8000-000000000001',
      p_branch: 'b-zoo0000001',
      p_reason: 'Only Zoo Road makes these',
      p_sold_at: ['main'],
      p_version: 1,
    });
    await open('History');
    const h = page.getByRole('dialog', { name: 'History: Shared card' });
    await h.getByText(/Owner changed from the business \(shared\) to Zoo Road/).waitFor();
    await page.screenshot({ path: `/tmp/item-history-${width}.png` });
    await page.keyboard.press('Escape');
  }
  // Reports group past sales by who owned the item when it was sold, not by who owns it now.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.keyboard.press('Escape');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Reports' }).click();
  await page.getByText('Profit', { exact: true }).click();
  const items = page.getByLabel('Items', { exact: true });
  await items.waitFor();
  assert.deepEqual(await items.locator('option').allInnerTexts(), [
    'Every item',
    'Shared items',
    "Zoo Road's own items",
    'Owner not recorded',
  ]);
  await items.selectOption({ label: "Zoo Road's own items" });
  await page
    .getByText(/20\.00/)
    .first()
    .waitFor();
  assert.equal(await page.getByText(/₦10\.00|₦30\.00/).count(), 0);
  await page.screenshot({ path: '/tmp/item-owner-report.png' });
  assert.deepEqual(errors, []);
  console.log('Item owner passed');
} catch (error) {
  if (browser)
    for (const context of browser.contexts())
      for (const page of context.pages())
        await page.screenshot({ path: '/tmp/item-owner-failure.png', fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
