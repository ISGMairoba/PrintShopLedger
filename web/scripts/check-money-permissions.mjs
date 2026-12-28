// Money permissions on screen: what someone may see but not change is shown and locked, the rest is not
// shown, and only a General Manager can change who has them.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { settingsSection } from './settings-navigation.mjs';
import { defaultBranding } from '../src/business-branding.mjs';
import { emptyLedger } from '../src/domain.mjs';
const port = 4235;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
setTimeout(() => {
  console.error('Money permissions check timed out');
  process.exit(1);
}, 150000).unref();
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
  let rank = 2;
  let pricing = {};
  let hidden = false;
  let settingsVersion = 1;
  let calls = 0;
  const item = (id, name, ownerBranch, soldAt = []) => ({
    material: {
      id: `aaaaaaaa-0000-4000-8000-00000000000${id}`,
      name,
      baseUnit: 'pcs',
      measurementUnit: 'pcs',
      available: 20,
      minimumStock: 0,
      archived: false,
      version: 1,
      createdAt: now,
    },
    service: {
      id: `bbbbbbbb-0000-4000-8000-00000000000${id}`,
      description: name,
      materialId: `aaaaaaaa-0000-4000-8000-00000000000${id}`,
      price: 50000,
      costing: { key: 'card', amount: 12300, per: 1, basis: 'own' },
      shelfItem: true,
      archived: false,
      version: 1,
      createdAt: now,
      soldAt,
      ownerBranch,
    },
  });
  const handler = async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/rest/'))
      sent.push([path.split('/').pop(), route.request().headers()['x-psl-branch'] ?? null]);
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
          role: rank === 5 ? 'developer' : 'admin',
          rank,
          accessLevel: rank,
          username: 'manager',
          staffName: 'Test User',
        },
      ];
    else if (hidden && path.endsWith('/rpc/get_business_settings'))
      result = {
        settings: { ...settings, pricing: { ...settings.pricing, enabled: true, ...pricing } },
        version: settingsVersion,
      };
    else if (hidden && path.endsWith('/business_settings')) result = [];
    else if (path.endsWith('/business_settings')) {
      result = [
        {
          settings: { ...settings, pricing: { ...settings.pricing, enabled: true, ...pricing } },
          version: settingsVersion,
        },
      ];
    } else if (path.endsWith('/get_ledger_changes'))
      result = {
        cursor: String(++calls),
        full: true,
        ledger: {
          ...emptyLedger(),
          materials: [item(1, 'Business card', null).material],
          services: [item(1, 'Business card', null).service],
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
    else if (path.endsWith('/get_item_history'))
      result = [
        {
          type: 'owner',
          at: now,
          by: 'Owner',
          from: 'b-zoo0000001',
          to: 'main',
          soldBefore: ['b-zoo0000001'],
          soldAfter: ['main', 'b-zoo0000001'],
          reason: 'Kano Road prints these now',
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
  await page.locator('.eyebrow').filter({ hasText: 'PrintShopLedger' }).first().waitFor();
  const go = async (name) => {
    if (page.viewportSize().width < 700) await page.getByRole('button', { name: /menu/i }).first().click();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
  };
  const start = async (as, permissions, width = 1280) => {
    rank = as;
    pricing = permissions;
    settingsVersion++;
    await page.setViewportSize({ width, height: 900 });
    const loaded = page.waitForResponse((r) => r.url().includes('/business_settings'));
    await page.reload();
    await loaded;
    await go('Services');
    await page.getByRole('row').filter({ hasText: 'Business card' }).waitFor();
  };
  const open = async () => {
    await page
      .getByRole('row')
      .filter({ hasText: 'Business card' })
      .getByRole('button', { name: 'Edit', exact: true })
      .click();
    const d = page.getByRole('dialog', { name: 'Edit service', exact: true });
    await d.waitFor();
    return d;
  };
  const add = page.getByRole('button', { name: 'Add service', exact: true });

  // A new business: an Admin changes prices, and is not shown costs.
  await start(2, { auditRanks: [3] });
  assert.equal(await page.getByText(/additional cost/).count(), 0);
  let d = await open();
  assert.equal(await d.getByText('Cost', { exact: true }).count(), 0);
  assert.equal(await d.getByLabel('Price (₦)', { exact: true }).isEditable(), true);
  await d.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await add.isDisabled(), false);

  // Sees costs, changes neither costs nor prices.
  for (const width of [1280, 390]) {
    await start(2, { auditRanks: [2, 3], costEditRanks: [3], priceEditRanks: [3] }, width);
    if (width > 700)
      await page.waitForFunction(() =>
        [...document.querySelectorAll('button')].some(
          (b) => b.textContent.trim() === 'Add service' && b.disabled,
        ),
      );
    d = await open();
    assert.equal(await d.getByLabel('Price (₦)', { exact: true }).isEditable(), false);
    await d.getByText(/can’t change selling prices/).waitFor();
    await d.locator('summary').filter({ hasText: 'Cost' }).click();
    await d.getByText('You can see costs but not change them.').waitFor();
    assert.equal(await d.locator('input[name=costPer]').isDisabled(), true);
    assert.equal(await d.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
    await page.screenshot({ path: `/tmp/money-editor-${width}.png` });
    await d.getByRole('button', { name: 'Cancel', exact: true }).click();
  }

  // Only a General Manager changes who has them.
  for (const width of [1280, 390]) {
    await start(5, { auditRanks: [3] }, width);
    await go('Business Settings');
    await settingsSection(page, 'Pricing templates');
    const box = (name) => page.getByRole('checkbox', { name, exact: true });
    assert.equal(await box('See costs: Admin').isChecked(), false);
    assert.equal(await box('Change costs: Admin').isDisabled(), true, 'Not without seeing them');
    await box('See costs: Admin').check();
    assert.equal(await box('Change costs: Admin').isDisabled(), false);
    assert.equal(await box('Change costs: Admin').isChecked(), false, 'Ticking one never ticks another');
    assert.equal(await box('See profit: Admin').isChecked(), false);
    assert.equal(await box('Change selling prices: Cashier').isDisabled(), true);
    await page.locator('.money-permissions').scrollIntoViewIfNeeded();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      'The page does not scroll sideways',
    );
    await page.screenshot({ path: `/tmp/money-settings-${width}.png` });
  }
  // Costs kept off the device: the settings row can't be read, so they come through the server function.
  hidden = true;
  await start(2, { auditRanks: [3], priceEditRanks: [3] });
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some(
      (b) => b.textContent.trim() === 'Add service' && b.disabled,
    ),
  );
  assert.match(await page.locator('body').innerText(), /Mairoba Studios/);
  assert.deepEqual(errors, []);
  console.log('Money permissions passed');
} catch (error) {
  if (browser)
    for (const context of browser.contexts())
      for (const page of context.pages())
        await page.screenshot({ path: '/tmp/money-permissions-failure.png', fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
