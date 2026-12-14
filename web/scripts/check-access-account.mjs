import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { defaultBranding } from '../src/business-branding.mjs';
import { allowedSettingsTabs, menuOrder, canAccessPage, pageAccessKey } from '../src/page-access.mjs';
import { featureOn } from '../src/business-type.mjs';
import { canSeeTemplateCosts } from '../src/pricing-templates.mjs';
import { pageName } from '../src/terms.mjs';
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4178', '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch('http://127.0.0.1:4178')).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {}),
  });
  for (const mobile of [false, true])
    for (const rank of [1, 2, 3, 5]) {
      const context = await browser.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
        serviceWorkers: 'block',
      });
      const id = '11111111-1111-4111-8111-111111111111',
        shop = '22222222-2222-4222-8222-222222222222',
        role = ['', 'cashier', 'admin', 'manager', 'general_manager', 'developer'][rank];
      const now = new Date().toISOString();
      let username = role,
        calls = 0,
        workspaceFailure = rank === 3,
        customSettings = null;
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
        email: 'test@example.invalid',
        user_metadata: { full_name: 'Test User' },
        app_metadata: { provider: 'email' },
        created_at: now,
      };
      await context.route('https://*.supabase.co/**', async (route) => {
        const path = new URL(route.request().url()).pathname,
          body = route.request().method() === 'POST' ? route.request().postDataJSON() : {};
        let result = {};
        if (path === '/auth/v1/token')
          result = {
            access_token: token,
            token_type: 'bearer',
            expires_in: 3600,
            refresh_token: 'mock-refresh',
            user,
          };
        else if (path === '/auth/v1/user') result = user;
        else if (path.endsWith('/list_business_shops')) {
          if (workspaceFailure) {
            await route.fulfill({
              status: 504,
              contentType: 'application/json',
              body: JSON.stringify({ message: 'Business lookup timed out' }),
            });
            return;
          }
          result = [{ id: shop, name: 'Test business' }];
        } else if (path.endsWith('/list_my_shops'))
          result = [
            {
              id: shop,
              name: 'Test business',
              role,
              rank,
              accessLevel: rank,
              userId: id,
              username,
              staffName: 'Test User',
            },
          ];
        else if (path.endsWith('/list_correction_requests')) result = [];
        else if (path.endsWith('/business_settings'))
          result = customSettings ? [{ settings: customSettings, version: 1 }] : [];
        else if (path.endsWith('/report_problems')) result = null;
        else if (path.endsWith('/my_subscription')) result = { state: 'none' };
        else if (path.endsWith('/get_notices')) result = [];
        else if (path.endsWith('/my_pin')) result = null;
        else if (path.endsWith('/my_page_limits') || path.endsWith('/customer_phone_elsewhere'))
          result = null;
        else if (path.endsWith('/report_device') || path.endsWith('/ack_device_sign_out'))
          result = { signOut: false };
        else if (/\/get_ledger(_changes)?$/.test(path))
          result = {
            customers: [],
            jobs: [],
            payments: [],
            materials: [],
            materialHistory: [],
            services: [],
            checkouts: [],
            drawerClosings: [],
            expenses: [],
            expenseHistory: [],
          };
        else if (path.endsWith('/update-credentials')) {
          calls++;
          assert.equal(body.userId, id);
          assert.equal(body.shopId, shop);
          assert.equal(body.currentPassword, 'current-password');
          if (body.action === 'username') username = body.username;
          else assert.equal(body.password, 'new-test-password');
          result = { message: body.action === 'username' ? 'Username saved.' : 'Password saved.' };
        } else throw Error('Unexpected request: ' + path);
        // Syncs ask for changes since a cursor; this test server always sends everything.
        if (path.endsWith('/get_ledger_changes')) result = { cursor: '1', full: true, ledger: result };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) });
      });
      const page = await context.newPage();
      await page.goto('http://127.0.0.1:4178');
      await page.getByLabel('Business email', { exact: true }).fill('test@example.invalid');
      await page.getByLabel('Business password', { exact: true }).fill('current-password');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      if (rank === 3) {
        await page.getByRole('heading', { name: 'Could not load your business', exact: true }).waitFor();
        assert.equal(
          await page.getByRole('heading', { name: 'Create your business workspace', exact: true }).count(),
          0,
          'Failed lookup must not offer duplicate workspace creation',
        );
        workspaceFailure = false;
        await page.getByRole('button', { name: 'Retry workspace lookup', exact: true }).click();
      }
      // The first sign-in on a device opens the first page of the person's menu.
      const home = pageName(
        menuOrder.find(
          (p) => p !== 'Partners' && pageAccessKey(p) !== 'Pricing Templates' && canAccessPage(p, rank),
        ),
      );
      await page.getByRole('heading', { name: home, exact: true }).waitFor();
      const open = async () => {
        if (mobile) await page.getByRole('button', { name: 'Menu', exact: true }).click();
      };
      await open();
      const nav = page.getByRole('navigation', { name: 'Main' });
      await nav.getByRole('button', { name: 'Counter', exact: true }).waitFor();
      assert.deepEqual(
        await nav.locator('button.nav-page').allTextContents(),
        // Material Waste and Stock Count are tabs of Materials (or Products) when either is allowed.
        menuOrder
          .filter(
            (p) =>
              pageAccessKey(p) !== 'Pricing Templates' &&
              canAccessPage(p, rank) &&
              !(
                (p === 'Material Waste' || p === 'Stock Count') &&
                (canAccessPage('Materials', rank) || canAccessPage('Edit Products', rank))
              ) &&
              // Partners is a feature that starts off.
              p !== 'Partners',
          )
          .map((p) => pageName(p))
          .concat('Help'),
      );
      await nav.getByRole('button', { name: 'My Account', exact: true }).click();
      await page.getByLabel('Username', { exact: true }).fill('bad name');
      assert.equal(await page.getByRole('button', { name: 'Save username', exact: true }).isDisabled(), true);
      await page.getByLabel('Username', { exact: true }).fill('valid.user');
      await page.getByLabel('Current password', { exact: true }).first().fill('current-password');
      await page.getByRole('button', { name: 'Save username', exact: true }).click();
      if (mobile) await open();
      await page
        .locator('.sidebar-user')
        .getByText('valid.user', { exact: true })
        .waitFor({ state: 'attached' });
      assert.equal(calls, 1);
      if (mobile) await nav.getByRole('button', { name: 'My Account', exact: true }).click();
      await page.getByLabel('Current password', { exact: true }).last().fill('current-password');
      await page.getByLabel('New password', { exact: true }).fill('new-test-password');
      await page.getByLabel('Confirm new password', { exact: true }).fill('different-password');
      await page.getByRole('button', { name: 'Save password', exact: true }).click();
      await page.getByText('New passwords must match.', { exact: true }).waitFor();
      assert.equal(calls, 1);
      await page.getByLabel('Confirm new password', { exact: true }).fill('new-test-password');
      await page.getByRole('button', { name: 'Save password', exact: true }).click();
      await page.getByText('Password saved.', { exact: true }).waitFor();
      assert.equal(calls, 2);
      await context.setOffline(true);
      await page.getByRole('button', { name: 'Save password', exact: true }).waitFor({ state: 'visible' });
      await delay(50);
      assert.equal(await page.getByRole('button', { name: 'Save password', exact: true }).isDisabled(), true);
      await context.setOffline(false);
      if (rank === 5) {
        await open();
        await nav.getByRole('button', { name: 'Business Settings', exact: true }).click();
        await page.getByLabel('Business name', { exact: true }).waitFor();
        assert.equal(await page.getByLabel('Business name', { exact: true }).inputValue(), 'Test business');
      }
      customSettings = {
        ...defaultBranding(),
        pricing: { ...defaultBranding().pricing, enabled: true },
        businessName: 'Test business',
        businessType: rank === 3 ? 'retail' : 'both',
        pageAccess: {
          1: ['Point of Service', 'Jobs', 'My Account', 'Pricing Templates'],
          2: ['Point of Service', 'My Account', 'Sale Adjustments'],
          3: ['Point of Service', 'My Account', 'My Sales', 'Business Settings', 'Pricing Templates'],
        },
        settingsTabs: { 2: ['Profile & logo'], 3: ['Receipts'] },
      };
      await page.reload();
      // After that, the app opens where the person left off.
      const left = rank === 5 ? 'Business Settings' : 'My Account';
      await page.getByRole('heading', { name: left, exact: true }).waitFor();
      await delay(150);
      await open();
      assert.deepEqual(
        await nav.locator('button.nav-page').allTextContents(),
        menuOrder
          .filter(
            (p) =>
              canAccessPage(pageAccessKey(p), rank, customSettings.pageAccess) &&
              featureOn(customSettings, pageAccessKey(p)) &&
              (p !== 'Pricing Templates' ||
                canSeeTemplateCosts(customSettings.pricing, rank) ||
                allowedSettingsTabs(rank, customSettings).includes('Pricing templates')) &&
              !(
                (p === 'Material Waste' || p === 'Stock Count') &&
                (canAccessPage('Materials', rank, customSettings.pageAccess) ||
                  canAccessPage('Edit Products', rank, customSettings.pageAccess))
              ) &&
              p !== 'Partners',
          )
          .map((p) => pageName(p))
          .concat('Help'),
      );
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        'Layout fits screen',
      );
      assert.equal(
        await nav.getByRole('button', { name: 'Price & compare', exact: true }).count(),
        rank === 1 || rank === 5 ? 1 : 0,
        'Template pricing follows the assigned page permission and the business type',
      );
      if (rank === 3) {
        // Manager given Business Settings sees only the tabs chosen for Manager, never Page access.
        await nav.getByRole('button', { name: 'Business Settings', exact: true }).click();
        const picker = page.getByLabel('Business settings section', { exact: true });
        const tabs = (await picker.isVisible())
          ? picker.locator('option')
          : page.getByRole('tablist', { name: 'Business settings sections' }).getByRole('tab');
        assert.deepEqual(
          (await tabs.allTextContents()).map((t) => t.trim()),
          ['Receipts'],
        );
      }
      await context.close();
    }
  console.log('Page access and account checks passed on desktop and mobile for all ranks.');
} finally {
  await browser?.close();
  server.kill();
}
