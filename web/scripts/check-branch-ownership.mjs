// Branch services on the Products page: an item of the business or another branch is read-only for a
// manager at a branch, before anything joins the offline queue (audit O1).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { defaultBranding } from '../src/business-branding.mjs';
import { emptyLedger } from '../src/domain.mjs';
const port = 4232;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
setTimeout(() => {
  console.error('Branch ownership check timed out');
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
      { id: 'b-old0000001', name: 'Old shop', address: '', phone: '', archived: true },
    ],
    branchAccess: { [id]: ['main', 'b-zoo0000001'] },
  };
  const problems = [];
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  const sent = [];
  let rejectSwitch = false;
  let zooOwner = 'b-zoo0000001';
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
        cursor: String(++calls),
        full: true,
        ledger: {
          ...emptyLedger(),
          materials: [
            item(1, 'Shared card').material,
            item(2, 'Zoo card').material,
            item(3, 'Kano card').material,
          ],
          services: [
            item(1, 'Shared card', null).service,
            item(2, 'Zoo card', zooOwner).service,
            // Given to Kano Road, and still sold here (audit H2).
            item(3, 'Kano card', 'main', ['b-zoo0000001']).service,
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
  await page.getByRole('heading', { name: 'Choose your branch', exact: true }).waitFor();
  await page.getByRole('button', { name: /Zoo Road/ }).click();
  await page.locator('.eyebrow').filter({ hasText: 'PrintShopLedger · Zoo Road' }).waitFor();
  for (const [width, height] of [
    [1280, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    if (width < 700) await page.getByRole('button', { name: /menu/i }).first().click();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Products' }).click();
    const row = (text) => page.getByRole('row').filter({ hasText: text });
    await row('Shared card').waitFor();
    // Shared by the business: read-only at Zoo Road, with the reason; its stock can still be changed.
    for (const name of width < 700 ? ['Edit'] : ['Edit', 'Icon, code & tags'])
      assert.equal(
        await row('Shared card').getByRole('button', { name, exact: true }).isDisabled(),
        true,
        name,
      );
    assert.match(await row('Shared card').innerText(), /belongs to the business/);
    if (width > 700) {
      assert.equal(await row('Shared card').getByRole('button', { name: 'Add stock' }).isDisabled(), false);
      assert.equal(await row('Shared card').getByRole('button', { name: 'Duplicate' }).isDisabled(), false);
    }
    assert.equal(
      await row('Zoo card').getByRole('button', { name: 'Edit', exact: true }).isDisabled(),
      false,
    );
    // An item given to another branch and still sold here: it stays on the list, only its owner changes
    // it, and its history says when that began.
    const given = row('Kano card');
    assert.equal(await given.getByRole('button', { name: 'Edit', exact: true }).isDisabled(), true);
    assert.match(await given.innerText(), /belongs to Kano Road/);
    if (width < 700) await given.getByRole('button', { name: 'More', exact: true }).click();
    await (width < 700 ? page.getByRole('dialog', { name: 'More actions' }) : given)
      .getByRole('button', { name: 'History', exact: true })
      .click();
    const history = page.getByRole('dialog', { name: 'History: Kano card' });
    await history.getByText(/Owner changed from Zoo Road to Kano Road/).waitFor();
    await history.getByText(/Kano Road prints these now/).waitFor();
    await page.keyboard.press('Escape');
    await history.waitFor({ state: 'detached' });
    if (width < 700) await page.keyboard.press('Escape');
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      'The page does not scroll sideways',
    );
    await page.screenshot({ path: `/tmp/branch-ownership-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  // Changing owner while an edit is open, then going offline: the edit is refused, and nothing waits
  // to be sent.
  await page
    .getByRole('row')
    .filter({ hasText: 'Zoo card' })
    .getByRole('button', { name: 'Edit', exact: true })
    .click();
  const d = page.getByRole('dialog').filter({ hasText: 'Save changes' });
  await d.getByLabel('Name', { exact: true }).fill('Zoo card renamed');
  zooOwner = null;
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await d.getByText(/belongs to the business/).waitFor({ timeout: 30000 });
  assert.equal(await d.getByRole('button', { name: 'Save changes', exact: true }).isDisabled(), true);
  assert.equal(
    sent.some(([name]) => /^apply_/.test(name)),
    false,
    'No change was sent',
  );
  assert.deepEqual(errors, []);
  console.log('Branch ownership passed');
} catch (error) {
  if (browser)
    for (const context of browser.contexts())
      for (const page of context.pages())
        await page.screenshot({ path: '/tmp/branch-ownership-failure.png', fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
