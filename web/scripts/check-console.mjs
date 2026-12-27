// The developer console (/console): its own sign-in, refusing business accounts; the business list,
// a business's overview, the activity log and the team, on desktop and phone.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { defaultBranding } from '../src/business-branding.mjs';
const port = 4199;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
setTimeout(() => {
  console.error('Console check timed out');
  process.exit(1);
}, 180000).unref();
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}`)).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await chromium.launch({ headless: true });
  for (const mobile of [false, true]) {
    const context = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
      serviceWorkers: 'block',
    });
    const id = '33333333-3333-4333-8333-333333333333',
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
      email: 'team@example.invalid',
      app_metadata: { provider: 'email' },
      user_metadata: {},
      created_at: now,
    };
    let member = null; // the first sign-in is a business account: not on the team
    const calls = [];
    const recoveries = [];
    const removed = [
      {
        id: 'removed-1',
        name: 'Former Studio',
        reason: 'Closed',
        madeBy: 'Owner',
        madeAt: now,
        rows: 24,
        bytes: 1500,
      },
    ];
    let settingsVersion = 5,
      settings = { ...defaultBranding(), businessName: 'Mairoba Studios' };
    const saved = [];
    const reasons = [];
    await context.route('https://*.supabase.co/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      calls.push(path.split('/').pop());
      let result = {};
      if (path === '/auth/v1/token')
        result = { access_token: token, token_type: 'bearer', expires_in: 3600, refresh_token: 'r', user };
      else if (path === '/auth/v1/user') result = user;
      else if (path === '/auth/v1/logout') result = {};
      else if (path.endsWith('/console_whoami')) result = member;
      else if (path.endsWith('/console_payment_ledger')) {
        const body = route.request().postDataJSON();
        const rows = [
          {
            id: 'p1',
            shopId: shop,
            business: 'Mairoba Studios',
            receiptNo: 12,
            amount: 250000,
            paidOn: now.slice(0, 10),
            method: 'Transfer',
            reference: 'BANK-12',
            planName: 'Standard',
            extendedTo: null,
            note: '',
            recordedAt: now,
            recordedBy: 'Owner',
          },
        ];
        result = { rows: rows.slice(0, body.p_limit), count: 1, validCount: 1, collected: 250000 };
      } else if (path.endsWith('/console_businesses'))
        result = [
          {
            id: shop,
            name: 'Mairoba Studios',
            createdAt: '2026-10-03T08:00:00Z',
            ownerEmail: 'shop@example.invalid',
            staff: 5,
            customers: 120,
            jobs: 480,
            sales30: 125000000,
            events7: 340,
            lastActivity: now,
            plan: 'Standard',
            subscription: 'active',
            problems: 1,
            tokens30: 1830,
            expiresAt: '2099-11-30T22:59:59Z',
          },
          {
            id: '44444444-4444-4444-8444-444444444444',
            name: 'Packrium',
            createdAt: '2026-10-10T08:00:00Z',
            ownerEmail: 'pack@example.invalid',
            staff: 2,
            customers: 4,
            jobs: 9,
            sales30: 450000,
            events7: 0,
            lastActivity: '2026-10-12T08:00:00Z',
          },
        ];
      else if (path.endsWith('/console_business'))
        result = {
          id: shop,
          name: 'Mairoba Studios',
          currency: 'NGN',
          createdAt: '2026-10-03T08:00:00Z',
          ownerEmail: 'shop@example.invalid',
          settingsVersion: 58,
          settingsChangedAt: now,
          staff: [
            {
              id: 's1',
              name: 'Ada',
              username: 'ada',
              role: 'manager',
              rank: 3,
              accessLevel: 3,
              archived: false,
              createdAt: now,
              lastActivity: now,
            },
            {
              id: 's2',
              name: 'Developer',
              username: 'developer',
              role: 'developer',
              rank: 5,
              accessLevel: 5,
              archived: false,
              createdAt: now,
              lastActivity: null,
            },
          ],
          records: {
            customers: 120,
            jobs: 480,
            payments: 400,
            services: 60,
            materials: 40,
            stockChanges: 900,
            expenses: 30,
            quotations: 5,
            events: 3000,
          },
          storageBytes: {
            jobs: 1200000,
            payments: 300000,
            customers: 50000,
            stockChanges: 400000,
            events: 2000000,
            settings: 566000,
          },
          daily: Array.from({ length: 30 }, (_, i) => ({
            day: `2026-10-${String(i + 1).padStart(2, '0')}`,
            events: i * 3,
            sales: i * 10000,
          })),
        };
      else if (path.endsWith('/console_removal')) result = null;
      else if (path.endsWith('/console_removed_businesses')) result = removed;
      else if (path.endsWith('/console_recover_business')) {
        const body = route.request().postDataJSON();
        recoveries.push([body.p_backup, body.p_name, body.p_reason]);
        removed.pop();
        result = { shop, rows: 24 };
      } else if (path.endsWith('/console_business_backups'))
        result = [
          {
            id: 'b1',
            kind: 'reset',
            reason: 'Start again',
            madeBy: 'Ishak',
            madeAt: now,
            rows: 17078,
            bytes: 9000000,
          },
        ];
      else if (path.endsWith('/console_restore_business')) {
        const body = route.request().postDataJSON();
        saved.push(['restore', body.p_backup, body.p_name, body.p_reason]);
        result = { rows: 17078, before: 'b3' };
      } else if (path.endsWith('/console_reset_business')) {
        const body = route.request().postDataJSON();
        saved.push(['reset', body.p_name, body.p_reason]);
        result = { backup: 'b2', rows: 120 };
      } else if (path.endsWith('/console_activity_page')) {
        const body = route.request().postDataJSON();
        const rows = [
          {
            id: 'a1',
            shopId: shop,
            business: 'Mairoba Studios',
            actorName: 'Owner',
            action: 'business.viewed',
            reason: null,
            details: {},
            at: now,
          },
          {
            id: 'a2',
            shopId: shop,
            business: 'Mairoba Studios',
            actorName: 'Owner',
            action: 'device.fresh-copy',
            reason: null,
            details: { device: 'Chrome on Android', id: 'd1' },
            at: now,
          },
        ].filter(
          (a) =>
            (!body.p_device || a.details.id === body.p_device) &&
            (!body.p_query || JSON.stringify(a).toLowerCase().includes(body.p_query.toLowerCase())),
        );
        result = { rows, count: rows.length, actors: ['Owner'], kinds: ['business', 'device'] };
      } else if (path.endsWith('/console_activity'))
        result = [
          {
            id: 'a1',
            shopId: shop,
            business: 'Mairoba Studios',
            actorName: 'Owner',
            action: 'business.viewed',
            reason: null,
            details: {},
            at: now,
          },
        ];
      else if (path.endsWith('/console_team'))
        result = [
          {
            userId: id,
            name: 'Owner',
            email: 'team@example.invalid',
            role: 'owner',
            disabled: false,
            addedAt: now,
          },
          {
            userId: 'u2',
            name: 'Helper',
            email: 'helper@example.invalid',
            role: 'support',
            disabled: false,
            addedAt: now,
          },
        ];
      else if (path.endsWith('/console_set_member')) result = null;
      else if (path.endsWith('/console_business_settings'))
        result = { settings, version: settingsVersion, modifiedAt: now };
      else if (path.endsWith('/console_save_business_settings')) {
        const body = route.request().postDataJSON();
        saved.push(['settings', body.p_version, body.p_settings.businessName]);
        settings = body.p_settings;
        settingsVersion += 1;
        result = { shop_id: shop, settings, version: settingsVersion, modified_at: now };
      } else if (path.endsWith('/console_save_staff')) {
        const body = route.request().postDataJSON();
        saved.push(['staff', body.p_action, body.p_data.id, body.p_data.role ?? null]);
        reasons.push(body.p_data.reason ?? null);
        result = null;
      } else if (path.endsWith('/console_devices') || path.endsWith('/console_devices_page')) {
        const rows = [
          {
            id: 'd1',
            openProblems: 1,
            name: 'Chrome on Android',
            userLabel: 'Ada',
            appVersion: 'abc1234 2026-10-27',
            pending: 2,
            held: 1,
            lastSynced: now,
            history: { checkedAt: now, checked: 412, differing: 0 },
            firstSeen: now,
            lastSeen: now,
            signOutRequestedAt: null,
            signedOutAt: null,
          },
          {
            id: 'd2',
            openProblems: 0,
            name: 'Safari on iPhone',
            userLabel: 'Tunde',
            appVersion: 'abc1234 2026-10-27',
            pending: 4,
            held: 0,
            lastSynced: new Date(Date.parse(now) - 3 * 86400000).toISOString(),
            history: {},
            firstSeen: now,
            lastSeen: now,
            signOutRequestedAt: null,
            signedOutAt: null,
            syncFailures: 3,
            syncFailedAt: now,
            syncError: 'Incomplete branch download.',
          },
        ];
        if (path.endsWith('/console_devices_page')) {
          const body = route.request().postDataJSON();
          const filtered = rows
            .filter(
              (d) =>
                (body.p_state !== 'failing' || d.syncFailures) &&
                (!body.p_query || JSON.stringify(d).toLowerCase().includes(body.p_query.toLowerCase())),
            )
            .map((d) => ({ ...d, shopId: shop, business: 'Mairoba Studios' }));
          result = { rows: filtered, count: filtered.length };
        } else result = rows;
      } else if (path.endsWith('/console_device_action')) {
        const body = route.request().postDataJSON();
        saved.push(['device', body.p_action, body.p_device]);
        result = null;
      } else if (path.endsWith('/console_plans'))
        result = [
          {
            id: 'standard',
            name: 'Standard',
            price: 5000000,
            periodDays: 30,
            maxDevices: 3,
            monthlyTokens: 5000,
            description: 'Small shops',
            archived: false,
            businesses: 1,
          },
        ];
      else if (path.endsWith('/console_subscription'))
        result = {
          subscription: {
            planId: 'standard',
            status: 'active',
            startsAt: '2026-10-01T00:00:00+01:00',
            expiresAt: '2099-11-30T22:59:59Z',
            graceDays: 3,
            expiryMode: 'read_only',
            pagesOff: [],
            message: '',
            maxDevices: null,
          },
          state: 'active',
          devices: 2,
          payments: [
            {
              id: 'p1',
              receiptNo: 12,
              planName: 'Standard',
              amount: 5000000,
              paidOn: '2026-10-01',
              method: 'Transfer',
              reference: 'TRF-1',
              extendedTo: '2099-11-30T22:59:59Z',
              note: '',
              recordedAt: now,
              recordedBy: 'Owner',
            },
          ],
        };
      else if (path.endsWith('/console_usage'))
        result = {
          from: '2026-10-01',
          to: '2026-10-31',
          tokens: 1830,
          operations: 940,
          byCategory: [
            { category: 'Sales', tokens: 1000, operations: 200 },
            { category: 'Jobs', tokens: 700, operations: 700 },
            { category: 'Customers', tokens: 130, operations: 40 },
          ],
          byKind: [
            { kind: 'checkout.completed', category: 'Sales', each: 5, operations: 200, tokens: 1000 },
            { kind: 'job.status_changed', category: 'Jobs', each: 1, operations: 700, tokens: 700 },
            { kind: 'customer.created', category: 'Customers', each: 1, operations: 40, tokens: 130 },
          ],
          daily: [
            { day: '2026-10-02', tokens: 120, operations: 60 },
            { day: '2026-10-03', tokens: 90, operations: 40 },
          ],
          monthlyTokens: 5000,
        };
      else if (path.endsWith('/console_usage_weights'))
        result = [
          { pattern: 'checkout.completed', category: 'Sales', tokens: 5 },
          { pattern: 'job.*', category: 'Jobs', tokens: 1 },
        ];
      else if (path.endsWith('/console_save_usage_weights')) {
        saved.push(['weights', route.request().postDataJSON().p_weights]);
        result = null;
      } else if (path.endsWith('/console_receipt_issuer'))
        result = {
          name: 'PrintShopLedger',
          address: '12 Allen Avenue, Ikeja, Lagos',
          phone: '0803 123 4567',
          email: 'hello@printshopledger.example',
          bank: 'Moniepoint · 1234567890 · Mairoba Studio',
          footer: 'Thank you for using PrintShopLedger.',
        };
      else if (path.endsWith('/console_save_receipt_issuer')) {
        saved.push(['issuer', route.request().postDataJSON().p_issuer.phone]);
        result = null;
      } else if (path.endsWith('/console_problems') || path.endsWith('/console_problems_page')) {
        const rows = [
          {
            id: 'pr1',
            shopId: shop,
            business: 'Mairoba Studios',
            deviceId: 'd1',
            device: 'Chrome on Android',
            kind: 'error',
            message: "Cannot read properties of undefined (reading 'total')",
            detail: { stack: 'TypeError: at Jobs', path: '/', appVersion: 'abc1234' },
            userLabel: 'Ada',
            appVersion: 'abc1234',
            count: 4,
            firstAt: now,
            lastAt: now,
            resolvedAt: null,
            resolvedBy: null,
          },
        ];
        if (path.endsWith('/console_problems_page')) {
          const body = route.request().postDataJSON();
          const filtered = rows.filter(
            (p) =>
              (!body.p_device || p.deviceId === body.p_device) &&
              (!body.p_kind || p.kind === body.p_kind) &&
              (!body.p_query || JSON.stringify(p).toLowerCase().includes(body.p_query.toLowerCase())),
          );
          result = { rows: filtered, count: filtered.length };
        } else result = rows;
      } else if (path.endsWith('/console_problem_action')) {
        const body = route.request().postDataJSON();
        saved.push(['problem', body.p_action, body.p_id]);
        result = null;
      } else if (path.endsWith('/console_trial_settings'))
        result = {
          enabled: false,
          planId: null,
          days: 14,
          graceDays: 3,
          expiryMode: 'read_only',
          pagesOff: [],
          message: '',
        };
      else if (path.endsWith('/console_business_backup'))
        result = {
          format: 'printshopledger-backup',
          version: 1,
          business: { id: shop, name: 'Mairoba Studios' },
        };
      else if (
        path.endsWith('/console_save_trial_settings') ||
        path.endsWith('/console_save_subscription') ||
        path.endsWith('/console_record_payment') ||
        path.endsWith('/console_save_plan')
      ) {
        const body = route.request().postDataJSON();
        saved.push([path.split('/').pop(), body.p_sub ?? body.p_payment ?? body.p_plan ?? body.p_trial]);
        result = path.endsWith('/console_record_payment') ? { id: 'p2', receiptNo: 13 } : null;
      } else if (path.endsWith('/console-staff')) {
        const body = route.request().postDataJSON();
        saved.push(['function', body.action, body.username ?? body.memberId]);
        result = { success: true };
      } else throw Error('Unexpected request: ' + path);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}/console`);
    await page.getByRole('heading', { name: 'PrintShopLedger console', exact: true }).waitFor();
    await page.screenshot({
      path: `/tmp/console-signin-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    const signIn = async () => {
      await page.getByLabel('Console email', { exact: true }).fill('team@example.invalid');
      await page.getByLabel('Password', { exact: true }).fill('a-long-test-password');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    };
    // A business account is refused.
    await signIn();
    await page.getByRole('alert').filter({ hasText: 'not on the console team' }).waitFor();
    member = { userId: id, role: 'support', name: 'Support', email: 'team@example.invalid' };
    await signIn();
    await page.getByRole('button', { name: 'Businesses', exact: true }).click();
    const backups = page.getByRole('table', { name: 'Removed businesses' });
    await backups.waitFor();
    assert.match(await backups.innerText(), /Former Studio/);
    assert.equal(await page.getByRole('button', { name: 'Bring back' }).count(), 0);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.getByLabel('Console email', { exact: true }).waitFor();
    assert.equal(new URL(page.url()).search, '');
    member = { userId: id, role: 'owner', name: 'Owner', email: 'team@example.invalid' };
    await signIn();
    await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
    await page.getByRole('button', { name: /Subscription collections.*₦2,500.00/ }).click();
    await page.getByRole('table', { name: 'Subscription payments' }).waitFor();
    assert.match(await page.getByRole('table', { name: 'Subscription payments' }).innerText(), /PSL-000012/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const searchPayments = page.getByPlaceholder('Business, reference or receipt');
    await searchPayments.fill('BANK-12');
    await page.getByText('Apply filters to update these totals.').waitFor();
    await searchPayments.fill('');
    await page.getByText('Apply filters to update these totals.').waitFor({ state: 'detached' });
    await page.getByRole('tab', { name: 'Subscriptions', exact: true }).click();
    await page.getByLabel('Subscription status').selectOption('active');
    assert.match(await page.getByRole('table', { name: 'Subscriptions' }).innerText(), /Mairoba Studios/);
    await page
      .getByRole('navigation', { name: 'Console' })
      .getByRole('button', { name: 'Dashboard', exact: true })
      .click();
    await page.getByRole('button', { name: /Open problems.*Businesses affected/ }).click();
    await page.getByLabel('Show', { exact: true }).selectOption('');
    const list = page.getByRole('table', { name: 'Businesses', exact: true });
    await list.waitFor();
    assert.match(
      await list.innerText(),
      /Mairoba Studios[\s\S]*shop@example\.invalid[\s\S]*480[\s\S]*₦1,250,000\.00/,
    );
    await page.getByRole('button', { name: 'Bring back', exact: true }).click();
    const recovery = page.getByRole('dialog', { name: 'Bring back Former Studio?' });
    await recovery.getByLabel('Reason (kept in the Activity log)').fill('Requested by owner');
    await recovery.getByLabel('Type Former Studio to confirm').fill('Former Studio');
    await recovery.getByRole('button', { name: 'Bring back', exact: true }).click();
    await page.getByText(/Former Studio is back.*suspended/).waitFor();
    assert.deepEqual(recoveries, [['removed-1', 'Former Studio', 'Requested by owner']]);
    await page.getByRole('button', { name: 'Bring back' }).waitFor({ state: 'detached' });
    await page.getByLabel('Search businesses').fill('pack');
    assert.equal(await list.locator('tbody tr').count(), 1);
    await page.getByLabel('Search businesses').fill('');
    // Filters (console audit C-14).
    await page.getByLabel('Show', { exact: true }).selectOption('problems');
    assert.match(await list.innerText(), /Mairoba Studios/);
    await page.getByLabel('Show', { exact: true }).selectOption('renewing');
    await page.getByText('No businesses match. Clear the search or filter.').waitFor();
    await page.getByLabel('Show', { exact: true }).selectOption('');
    await page.getByLabel('Sort by').selectOption('sales');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: `/tmp/console-${mobile ? 'mobile' : 'desktop'}.png`, fullPage: true });
    // A business's overview.
    await page.getByLabel('Search businesses').fill('Mairoba');
    await list.getByRole('button', { name: 'Mairoba Studios', exact: true }).click();
    await page.getByRole('heading', { name: 'Mairoba Studios', exact: true }).waitFor();
    // A full backup downloads as one file.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download backup', exact: true }).click(),
    ]);
    assert.match(download.suggestedFilename(), /^mairoba-studios-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const backupFile = JSON.parse(
      await (await import('node:fs/promises')).readFile(await download.path(), 'utf8'),
    );
    assert.equal(backupFile.format, 'printshopledger-backup');
    // Business settings: the business's own settings page, saved from the console.
    await page.getByRole('tab', { name: 'Business settings', exact: true }).click();
    await page.getByLabel('Business name', { exact: true }).waitFor();
    await page.screenshot({
      path: `/tmp/console-settings-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    await page.getByLabel('Business name', { exact: true }).fill('Mairoba Studios Ltd');
    await page.getByRole('button', { name: 'Save business details', exact: true }).click();
    await page.getByRole('button', { name: 'Save business details', exact: true }).isDisabled();
    for (let i = 0; i < 50 && !saved.some((x) => x[0] === 'settings'); i++) await delay(100);
    assert.deepEqual(
      saved.find((x) => x[0] === 'settings'),
      ['settings', 5, 'Mairoba Studios Ltd'],
    );
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    // Business data: server backups, and a reset that needs the name typed and a reason (audit C-18).
    await page.getByRole('tab', { name: 'Overview', exact: true }).click();
    assert.match(
      await page.getByRole('table', { name: 'Server backups' }).innerText(),
      /Before a reset[\s\S]*17,078/,
    );
    await page.getByRole('button', { name: 'Reset business data', exact: true }).click();
    const reset = page.getByRole('dialog', { name: 'Reset Mairoba Studios?' });
    await reset.getByLabel('Reason (kept in the Activity log)').fill('Owner asked to start again');
    const resetButton = reset.getByRole('button', { name: 'Reset business data', exact: true });
    assert.equal(await resetButton.isDisabled(), true);
    await reset.getByLabel('Type Mairoba Studios to confirm').fill('Mairoba Studios');
    await resetButton.click();
    await page.getByText('Mairoba Studios is reset. 120 records are in a server backup.').waitFor();
    assert.deepEqual(saved.at(-1), ['reset', 'Mairoba Studios', 'Owner asked to start again']);
    saved.pop();
    // Restore a server backup: the name and a reason again.
    await page
      .getByRole('table', { name: 'Server backups' })
      .getByRole('button', { name: 'Restore' })
      .click();
    const restore = page.getByRole('dialog', { name: /^Restore Mairoba Studios from/ });
    await restore.getByLabel('Reason (kept in the Activity log)').fill('Reset by mistake');
    await restore.getByLabel('Type Mairoba Studios to confirm').fill('Mairoba Studios');
    await restore.getByRole('button', { name: 'Restore', exact: true }).click();
    await page.getByText('Mairoba Studios is restored: 17,078 records are back.').waitFor();
    assert.deepEqual(saved.at(-1), ['restore', 'b1', 'Mairoba Studios', 'Reset by mistake']);
    saved.pop();
    // Staff & access: change a role, remove access, set a password, add staff.
    await page.getByRole('tab', { name: 'Staff & access', exact: true }).click();
    await page.screenshot({
      path: `/tmp/console-staff-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    // Changing a role and removing access ask first, with a reason (console audit C-8, C-9).
    await page.getByLabel('Role of Ada', { exact: true }).selectOption('admin');
    const roleDialog = page.getByRole('dialog', { name: "Change Ada's role?" });
    await roleDialog.getByText('Ada goes from Manager to Admin.').waitFor();
    await roleDialog.getByLabel('Reason (kept in the Activity log)').fill('Promoted by the owner');
    await roleDialog.getByRole('button', { name: 'Change role', exact: true }).click();
    await page.getByText('Ada is now Admin.').waitFor();
    assert.equal(reasons.at(-1), 'Promoted by the owner');
    const staffTable = page.getByRole('table', { name: 'Staff accounts' });
    await staffTable.getByRole('row', { name: /Ada/ }).getByRole('button', { name: 'Remove access' }).click();
    const accessDialog = page.getByRole('dialog', { name: "Remove Ada's access?" });
    await accessDialog.getByLabel('Reason (kept in the Activity log)').fill('Left the business');
    await accessDialog.getByRole('button', { name: 'Remove access', exact: true }).click();
    await page.getByText('Ada can no longer sign in.').waitFor();
    if (mobile) {
      // On phones the other actions are under More.
      await staffTable.getByRole('row', { name: /Ada/ }).getByRole('button', { name: 'More' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Set password' }).click();
    } else
      await staffTable
        .getByRole('row', { name: /Ada/ })
        .getByRole('button', { name: 'Set password' })
        .click();
    // Generate fills a readable password and shows it (console audit C-12).
    await page.getByRole('button', { name: 'Generate', exact: true }).first().click();
    assert.match(
      await page.getByLabel('New password', { exact: true }).inputValue(),
      /^[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}$/,
    );
    await page.getByLabel('New password', { exact: true }).fill('a-new-staff-password');
    await page.getByRole('button', { name: 'Set password', exact: true }).last().click();
    await page.getByText('New password set for Ada. Tell them in person.').waitFor();
    await page.getByLabel('Name', { exact: true }).fill('Bola');
    await page.getByLabel('Username', { exact: true }).fill('bola');
    await page.getByLabel('Starting password', { exact: true }).fill('a-staff-start-password');
    await page.getByRole('button', { name: 'Add staff', exact: true }).click();
    await page.getByText('Staff account added.').waitFor();
    assert.deepEqual(
      saved.filter((x) => x[0] !== 'settings'),
      [
        ['staff', 'edit', 's1', 'admin'],
        ['staff', 'revoke', 's1', null],
        ['function', 'reset-password', 's1'],
        ['function', 'create', 'bola'],
      ],
    );
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    // Devices: who uses each device, its sync and History check; sign one out.
    await page.getByRole('tab', { name: 'Devices', exact: true }).click();
    await page.waitForURL(/section=devices/);
    const deviceTable = page.getByRole('table', { name: 'Devices' });
    await deviceTable.waitFor();
    await page.screenshot({
      path: `/tmp/console-devices-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    assert.match(
      await deviceTable.innerText(),
      /Chrome on Android[\s\S]*Ada[\s\S]*In use[\s\S]*2 unsent[\s\S]*1 waiting for review[\s\S]*All 412 match/,
    );
    // A device whose syncs keep failing comes first, with its error (console audit C-1, C-2).
    assert.match(
      await deviceTable.innerText(),
      /Safari on iPhone[\s\S]*Sync failing[\s\S]*4 unsent[\s\S]*3 failed syncs in a row[\s\S]*Incomplete branch download[\s\S]*Chrome on Android/,
    );
    await deviceTable.getByRole('button', { name: 'Fresh copy', exact: true }).first().click();
    await page.getByText('Safari on iPhone downloads a fresh copy the next time it syncs.').waitFor();
    assert.deepEqual(saved.at(-1), ['device', 'fresh-copy', 'd2']);
    // Signing out asks first: Cancel, then Sign out.
    const chrome = deviceTable.getByRole('row').filter({ hasText: 'Chrome on Android' });
    if (mobile) {
      // On a phone the first action shows; the rest are under More.
      await chrome.getByRole('button', { name: 'More', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'More actions' })
        .getByRole('button', { name: 'Sign out', exact: true })
        .click();
    } else await chrome.getByRole('button', { name: 'Sign out', exact: true }).click();
    const confirm = page.getByRole('dialog', { name: 'Sign out this device?' });
    await confirm.getByText('2 unsent now').waitFor();
    await confirm.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.getByText('Chrome on Android will sign out the next time it syncs.').waitFor();
    assert.deepEqual(saved.at(-1), ['device', 'sign-out', 'd1']);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    // Subscription: plan, dates and what happens on expiry; a payment extends it.
    await page.getByRole('tab', { name: 'Subscription', exact: true }).click();
    assert.match(await page.locator('.stats').innerText(), /Active[\s\S]*Standard[\s\S]*2 of 3/);
    assert.match(
      await page.getByRole('table', { name: 'Payments' }).innerText(),
      /₦50,000\.00[\s\S]*Transfer/,
    );
    await page.getByLabel('When it runs out').selectOption('pages_off');
    await page.getByLabel('Reports', { exact: true }).check();
    await page.getByLabel('Point of Service', { exact: true }).check();
    await page.getByLabel('Message to the business', { exact: true }).fill('Please renew.');
    await page.screenshot({
      path: `/tmp/console-subscription-form-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    assert.equal(await page.getByRole('button', { name: 'Record payment', exact: true }).isDisabled(), true);
    await page.getByLabel('Reason (for the activity log)', { exact: true }).fill('Agreed by phone');
    await page.getByRole('button', { name: 'Save subscription', exact: true }).click();
    await page.getByText('Subscription saved.', { exact: false }).waitFor();
    const sub = saved.at(-1);
    assert.equal(sub[0], 'console_save_subscription');
    assert.equal(sub[1].planId, 'standard');
    assert.equal(sub[1].expectedExpiry, '2099-11-30T22:59:59Z');
    assert.equal(sub[1].expiryMode, 'pages_off');
    assert.deepEqual(sub[1].pagesOff, ['Reports', 'Point of Service']);
    assert.equal(sub[1].expiresAt, '2099-11-30T23:59:59+01:00');
    assert.equal(sub[1].maxDevices, null);
    assert.equal(sub[1].reason, 'Agreed by phone');
    await page.waitForFunction(() => !document.querySelector('input[name="extendTo"]')?.matches(':disabled'));
    assert.equal(await page.locator('input[name="extendTo"]').getAttribute('min'), '2099-12-01');
    assert.equal(await page.getByLabel('Amount (₦)', { exact: true }).inputValue(), '50000');
    assert.equal(await page.getByLabel('Extend the subscription to the end of').inputValue(), '2099-12-30');
    await page.getByLabel('Method', { exact: true }).fill('Cash');
    await page.getByRole('button', { name: 'Record payment', exact: true }).click();
    await page.getByText('Payment recorded. The subscription now runs until', { exact: false }).waitFor();
    // The payment's receipt downloads as a PDF.
    const [receipt] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download receipt PSL-000012', exact: true }).click(),
    ]);
    assert.equal(receipt.suggestedFilename(), 'PSL-000012-mairoba-studios.pdf');
    await receipt.saveAs(`/tmp/console-receipt-${mobile ? 'mobile' : 'desktop'}.pdf`);
    const pdf = await (await import('node:fs/promises')).readFile(await receipt.path());
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    const paid = saved.at(-1);
    assert.equal(paid[0], 'console_record_payment');
    assert.equal(paid[1].amount, 5000000);
    assert.equal(paid[1].method, 'Cash');
    assert.equal(paid[1].expectedStatus, 'active');
    assert.equal(paid[1].extendedTo, '2099-12-30T23:59:59+01:00');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({
      path: `/tmp/console-subscription-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    // Usage in tokens.
    await page.getByRole('tab', { name: 'Usage', exact: true }).click();
    await page.getByRole('table', { name: 'Usage by operation' }).waitFor();
    assert.match(
      await page.locator('.stats').innerText(),
      /1,830[\s\S]*940[\s\S]*5,000 \/ month[\s\S]*37% used/,
    );
    assert.match(
      await page.getByRole('table', { name: 'Usage by operation' }).innerText(),
      /Sale \(checkout\)[\s\S]*1,000/,
    );
    await page.screenshot({
      path: `/tmp/console-usage-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole('tab', { name: 'Overview', exact: true }).click();
    assert.match(await page.locator('.stats').innerText(), /120[\s\S]*480 jobs[\s\S]*4\.3 MB/);
    assert.match(await page.getByRole('table', { name: 'Staff accounts' }).innerText(), /Ada[\s\S]*Manager/);
    assert.equal(await page.locator('.console-bars i').count(), 30);
    assert.ok(new URL(page.url()).search.includes('business='));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({
      path: `/tmp/console-business-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    // Back, the activity log and the team.
    await page.goBack();
    await list.waitFor();
    assert.equal(await page.getByLabel('Search businesses').inputValue(), 'Mairoba');
    assert.match(await list.innerText(), /Active[\s\S]*Standard/);
    assert.match(await list.innerText(), /1 open problem/);
    assert.match(await list.innerText(), /1,830/);
    // The platform device directory can filter before paging and link into the existing device manager.
    await page
      .getByRole('navigation', { name: 'Console' })
      .getByRole('button', { name: 'Devices', exact: true })
      .click();
    const directory = page.getByRole('table', { name: 'All devices' });
    await directory.waitFor();
    await page.getByLabel('Device status').selectOption('failing');
    await directory.getByRole('button', { name: 'Safari on iPhone', exact: true }).waitFor();
    assert.equal(await directory.locator('tbody tr').count(), 1);
    await page.getByLabel('Device status').selectOption('');
    await directory.getByRole('button', { name: 'Chrome on Android', exact: true }).waitFor();
    await directory
      .locator('tbody tr')
      .filter({ hasText: 'Chrome on Android' })
      .getByRole('button', { name: 'History' })
      .click();
    await page
      .getByRole('table', { name: 'Console activity' })
      .getByText('Asked a device for a fresh copy')
      .waitFor();
    assert.match(page.url(), /device=d1/);
    await page.goBack();
    await directory.waitFor();
    await directory.getByRole('button', { name: '1 open problem', exact: true }).click();
    await page.getByRole('table', { name: 'Problems' }).waitFor();
    assert.match(page.url(), /device=d1/);
    await page
      .getByRole('table', { name: 'Problems' })
      .getByRole('button', { name: 'Chrome on Android', exact: true })
      .click();
    await page.getByRole('tab', { name: 'Devices', selected: true }).waitFor();
    await page.locator('#device-d1.console-device-focus').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    // Problems reported by devices.
    await page.getByRole('button', { name: 'Problems', exact: true }).click();
    const problemTable = page.getByRole('table', { name: 'Problems' });
    assert.match(
      await problemTable.innerText(),
      /Error[\s\S]*Cannot read properties[\s\S]*Mairoba Studios[\s\S]*Chrome on Android[\s\S]*4 times/,
    );
    await page.screenshot({
      path: `/tmp/console-problems-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    await problemTable.getByRole('button', { name: 'Mark fixed', exact: true }).click();
    await page.getByText('Marked as fixed.', { exact: false }).waitFor();
    assert.deepEqual(saved.at(-1), ['problem', 'resolve', 'pr1']);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    // Plans: add one with a device limit.
    await page.getByRole('button', { name: 'Plans', exact: true }).click();
    await page.getByRole('table', { name: 'Plans' }).waitFor();
    await page.screenshot({
      path: `/tmp/console-plans-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Add plan', exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill('Pro Shop');
    await page.getByLabel('Price (₦)', { exact: true }).fill('20000');
    await page.getByLabel('Most devices', { exact: true }).fill('5');
    await page.screenshot({
      path: `/tmp/console-plan-form-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    await page.getByText('Pro Shop saved.').waitFor();
    assert.deepEqual(saved.at(-1), [
      'console_save_plan',
      {
        id: 'pro-shop',
        name: 'Pro Shop',
        price: 2000000,
        periodDays: 30,
        maxDevices: 5,
        maxBranches: null,
        monthlyTokens: null,
        description: '',
        archived: false,
      },
    ]);
    // Token values.
    await page.getByLabel('Tokens 1', { exact: true }).fill('6');
    await page.getByRole('button', { name: 'Save token values', exact: true }).click();
    await page.getByText('Token values saved.').waitFor();
    assert.deepEqual(saved.at(-1), [
      'weights',
      [
        { pattern: 'checkout.completed', category: 'Sales', tokens: 6 },
        { pattern: 'job.*', category: 'Jobs', tokens: 1 },
      ],
    ]);
    // Receipt details (who receipts come from).
    await page.getByLabel('Phone', { exact: true }).fill('0809 999 0000');
    await page.getByRole('button', { name: 'Save receipt details', exact: true }).click();
    await page.getByText('Receipt details saved.').waitFor();
    assert.deepEqual(saved.at(-1), ['issuer', '0809 999 0000']);
    // The free trial for new businesses.
    await page.getByLabel('Give every new business a free trial', { exact: true }).check();
    await page.getByLabel('Trial plan').selectOption('standard');
    await page.getByLabel('Trial length (days)', { exact: true }).fill('21');
    await page.screenshot({
      path: `/tmp/console-trial-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Save trial', exact: true }).click();
    await page.getByText('New businesses now get a 21-day trial.').waitFor();
    assert.deepEqual(saved.at(-1), [
      'console_save_trial_settings',
      {
        enabled: true,
        planId: 'standard',
        days: 21,
        graceDays: 3,
        expiryMode: 'read_only',
        pagesOff: [],
        message: '',
      },
    ]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole('button', { name: 'Activity log', exact: true }).click();
    await page.getByRole('table', { name: 'Console activity' }).waitFor();
    await page.screenshot({
      path: `/tmp/console-activity-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    const activityText = await page.getByRole('table', { name: 'Console activity' }).innerText();
    assert.match(activityText, /Owner/);
    assert.match(activityText, /Opened business/);
    // Activity filters (console audit C-23).
    await page.getByLabel('Search activity').fill('no such words');
    await page.getByText('Nothing yet.').waitFor();
    await page.getByLabel('Search activity').fill('');
    await page.getByRole('button', { name: 'Team', exact: true }).click();
    const teamTable = page.getByRole('table', { name: 'Console team' });
    await teamTable.waitFor();
    await page.screenshot({ path: `/tmp/console-team-${mobile ? 'mobile' : 'desktop'}.png`, fullPage: true });
    await teamTable.getByRole('button', { name: 'Make owner', exact: true }).click();
    await page.getByText('Helper is now an owner.').waitFor();
    assert.ok(calls.includes('console_set_member'));
    await page.getByRole('heading', { name: 'Add a team member', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.getByLabel('Console email', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Console passed: ${mobile ? 'phone' : 'desktop'}`);
  }
} catch (error) {
  if (browser)
    for (const context of browser.contexts())
      for (const page of context.pages())
        await page.screenshot({ path: '/tmp/console-failure.png', fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
