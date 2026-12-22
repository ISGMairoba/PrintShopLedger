import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { webkit, devices } from 'playwright';
import { pick, pickedValue, pickOptions } from './pick.mjs';
const openFilters = async (scope) => {
  const toggle = scope.locator('.filter-button').first();
  if ((await toggle.count()) && (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  return scope;
};
const openMore = async (scope) => {
  // Pages with a single extra action show it directly; others put it under More.
  const toggle = scope.locator('.toolbar-actions .more-menu > button').first();
  if (!(await toggle.count())) return scope;
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await scope.locator('.more-menu-panel').first().waitFor();
  return scope;
};

const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch('http://127.0.0.1:4173')).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await webkit.launch({ headless: true });
  const page = await browser.newPage({ ...devices['iPhone 13'] });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  async function fits(label) {
    const overflow = await page.evaluate(() => {
      const viewport = document.documentElement.clientWidth;
      const nodes = [
        ...document.querySelectorAll(
          'main,.panel,.mobile-list,dialog[open],dialog[open] .modal-body,dialog[open] aside',
        ),
      ];
      return {
        width: viewport,
        scroll: document.documentElement.scrollWidth,
        wide: nodes
          .filter((node) => {
            const rect = node.getBoundingClientRect();
            return (
              rect.width > 0 &&
              (rect.left < -0.5 || rect.right > viewport + 0.5 || node.scrollWidth > node.clientWidth + 1)
            );
          })
          .map((node) => ({
            tag: node.tagName,
            class: node.className,
            width: node.clientWidth,
            scroll: node.scrollWidth,
          })),
      };
    });
    if (overflow.wide.length)
      console.log(
        'Overflow descendants',
        await page.evaluate(() =>
          [...document.querySelectorAll('dialog[open] *')]
            .filter(
              (node) =>
                node.getBoundingClientRect().width > 0 &&
                (node.getBoundingClientRect().right > document.documentElement.clientWidth + 1 ||
                  node.scrollWidth > node.clientWidth + 1),
            )
            .map((node) => ({
              tag: node.tagName,
              class: node.className,
              width: node.getBoundingClientRect().width,
              client: node.clientWidth,
              scroll: node.scrollWidth,
              text: node.textContent?.slice(0, 50),
            })),
        ),
      );
    assert.ok(
      overflow.scroll <= overflow.width + 1 && overflow.wide.length === 0,
      label + ': ' + JSON.stringify(overflow),
    );
  }
  async function navigate(name) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await delay(250);
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await fits('Sidebar');
    await page.getByRole('button', { name, exact: true }).click();
  }
  await page.goto('http://127.0.0.1:4173');
  const touchPolicy = await page.evaluate(() => ({
    gestureBlocked: !document.dispatchEvent(new Event('gesturestart', { cancelable: true })),
    rootAction: getComputedStyle(document.documentElement).touchAction,
  }));
  assert.equal(touchPolicy.gestureBlocked, true);
  assert.equal(touchPolicy.rootAction, 'pan-x pan-y');
  await fits('Business login');
  await page.getByRole('button', { name: 'Explore demo' }).click();
  await fits('Empty jobs');
  await navigate('Materials');
  await page.getByRole('button', { name: 'Add material', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: 'Add material' });
  await dialog.getByLabel('Name', { exact: true }).fill('Paper' + 'X'.repeat(150));
  await dialog.getByLabel('Measurement unit', { exact: true }).fill('SquareMetres' + 'X'.repeat(20));
  assert.ok(
    Number.parseFloat(
      await dialog.getByLabel('Name', { exact: true }).evaluate((node) => getComputedStyle(node).fontSize),
    ) >= 16,
    'Safari inputs avoid focus zoom',
  );
  await fits('Material editor');
  await dialog.getByRole('button', { name: 'Save material', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await fits('Action menu');
  await page
    .getByRole('dialog', { name: 'More actions' })
    .getByRole('button', { name: 'Add to stock', exact: true })
    .click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Quantity to add').fill('999999999999');
  await fits('Stock editor');
  await dialog.getByRole('button', { name: 'Add to stock', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  await (await openMore(page)).getByRole('button', { name: 'Audit view', exact: true }).click();
  await fits('Materials audit');
  await navigate('Services');
  await page.getByRole('button', { name: 'Add service', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Service description').fill('Printing' + 'X'.repeat(140));
  await pick(dialog, 'Base material', { text: 'Paper' });
  await dialog.getByLabel('Price (₦)').fill('999999999');
  await fits('Service editor');
  await dialog.getByRole('button', { name: 'Save service', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  await fits('Services');
  await navigate('Customers');
  await page.getByRole('button', { name: 'Add customer', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Full name').fill('Customer' + 'X'.repeat(140));
  await dialog.getByLabel('Phone number').fill('08012345678');
  await dialog.getByLabel('Address').fill('Address' + 'X'.repeat(300));
  await dialog.getByLabel('Credit limit (₦)').fill('999999999');
  await fits('Customer editor');
  await dialog.getByRole('button', { name: 'Save customer', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  await (await openMore(page)).getByRole('button', { name: 'Audit view', exact: true }).click();
  await fits('Customers audit');
  const privacy = (name) => page.getByRole('button', { name, exact: true });
  const table = page.locator('main .table-wrap').first();
  await privacy('Hide customer info').click();
  assert.doesNotMatch(await table.innerText(), /CustomerXXXX|08012345678|AddressXXXX/);
  await privacy('Hide amounts').click();
  await privacy('Show customer info').click();
  assert.match(await table.innerText(), /CustomerXXXX/);
  await privacy('Show amounts').click();
  await navigate('Jobs');
  await page.getByRole('button', { name: 'New job', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Add job' });
  await dialog.waitFor();
  const normalHeaderHeight = (await dialog.locator('.modal-header').boundingBox()).height;
  await dialog.getByRole('combobox', { name: 'Service', exact: true }).evaluate((field) => {
    field.focus({ preventScroll: true });
    Object.defineProperties(visualViewport, {
      height: { configurable: true, value: 350 },
      offsetTop: { configurable: true, value: 52 },
    });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await dialog.locator('.modal-footer').waitFor({ state: 'hidden' });
  const compactHeader = await dialog.locator('.modal-header').boundingBox();
  assert.ok(compactHeader.height < normalHeaderHeight, 'Checkout header compacts above the keyboard');
  assert.ok(compactHeader.y >= 52, 'Checkout title stays within the visible viewport');
  await dialog.getByRole('button', { name: 'Close', exact: true }).waitFor({ state: 'visible' });
  await page.evaluate(() => {
    delete visualViewport.height;
    delete visualViewport.offsetTop;
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await dialog.getByRole('button', { name: 'Complete checkout', exact: true }).waitFor({ state: 'visible' });
  assert.equal((await dialog.locator('.modal-header').boundingBox()).height, normalHeaderHeight);

  await dialog.getByRole('combobox', { name: 'Customer name or phone' }).fill('Customer');
  await dialog.getByRole('listbox', { name: 'Customer suggestions' }).getByRole('option').first().tap();
  await pick(dialog, 'Service', { index: 0 });
  await dialog.getByLabel('Job description').fill('Large job');
  await dialog.getByLabel('Money received (₦)').fill('0');
  await fits('Job editor');
  await dialog.getByRole('button', { name: 'Complete checkout', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  const sheet = page.getByRole('dialog').locator('.receipt-sheet');
  await sheet.waitFor();
  assert.ok(
    await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    'Receipt fits without horizontal scrolling',
  );
  assert.ok(
    await sheet.evaluate((el) =>
      Array.from(el.querySelectorAll('.meta td:not(.k)')).every((cell) => cell.clientWidth > 100),
    ),
    'Customer and date have readable space',
  );
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await fits('Jobs with large amounts');
  await navigate('Payments');
  await page.getByRole('button', { name: 'Record payment', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Receive payment' });
  await dialog.waitFor();
  await dialog.getByRole('combobox', { name: 'Customer name or phone' }).fill('Customer');
  await dialog.getByRole('listbox', { name: 'Customer suggestions' }).getByRole('option').first().tap();
  await dialog.getByLabel('Money received (₦)').fill('100');
  await fits('Payment editor and date input');
  await dialog.getByRole('button', { name: 'Complete checkout', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await fits('Payments');
  // Date filters open on their own row; From and To must sit side by side without overlapping.
  async function datesFit(label) {
    await page.getByRole('button', { name: /^Dates:/ }).click();
    await page.getByLabel('Period', { exact: true }).selectOption('custom');
    await fits(label);
    const from = await page.getByLabel('From', { exact: true }).boundingBox(),
      to = await page.getByLabel('To', { exact: true }).boundingBox();
    assert.ok(
      from.x + from.width <= to.x + 1 || from.y + from.height <= to.y + 1,
      label + ': From and To do not overlap',
    );
  }
  await datesFit('Payments date filter');
  await navigate('Stock History');
  await fits('Stock History filters');
  await datesFit('Stock History date filter');
  await page.getByLabel('From', { exact: true }).fill('2020-01-01');
  await (await openFilters(page)).getByRole('button', { name: 'Reset filters', exact: true }).click();
  assert.equal(await page.getByLabel('Period', { exact: true }).inputValue(), 'all');
  const bar = page.locator('.mobile-app-bar');
  assert.equal(await bar.evaluate((node) => getComputedStyle(node).position), 'fixed', 'Menu bar is fixed');
  await page.evaluate(() =>
    window.scrollTo(0, Math.min(350, document.documentElement.scrollHeight - innerHeight)),
  );
  await delay(300);
  assert.ok(
    await bar.evaluate((node) => node.classList.contains('mobile-app-bar-hidden')),
    'Scrolling down hides menu bar',
  );
  await page.evaluate(() => window.scrollBy(0, -50));
  await delay(300);
  assert.ok(
    await bar.evaluate((node) => !node.classList.contains('mobile-app-bar-hidden')),
    'Scrolling up reveals menu bar',
  );
  assert.ok(Math.abs((await bar.boundingBox()).y) < 1, 'Revealed menu bar remains at screen top');
  await delay(2800);
  assert.ok(
    await bar.evaluate((node) => node.classList.contains('mobile-app-bar-hidden')),
    'Idle menu bar hides after timeout',
  );
  await page.evaluate(() => window.scrollBy(0, -30));
  await delay(300);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await delay(2800);
  assert.ok(
    await page.getByRole('dialog', { name: 'Navigation' }).isVisible(),
    'Navigation remains open beyond hide timeout',
  );
  await page
    .getByRole('dialog', { name: 'Navigation' })
    .getByRole('button', { name: 'Menu', exact: true })
    .click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await delay(300);
  await page.getByRole('button', { name: 'Details', exact: true }).first().click();
  await fits('History details');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await navigate('Print Settings');
  await fits('Print Settings');
  await page.getByRole('button', { name: 'Edit settings', exact: true }).click();
  await fits('Print settings editor');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.setViewportSize({ width: 844, height: 390 });
  await fits('iPhone 13 landscape');
  assert.deepEqual(errors, []);
  await checkSlowWorkspace(browser);
  console.log(
    'iPhone 13 WebKit checks passed: long records, large amounts, sidebar, lists, audit, filters, date inputs, editors and landscape.',
  );
} catch (error) {
  console.error(error);
  throw error;
} finally {
  await browser?.close();
  server.kill();
}

async function checkSlowWorkspace(browser) {
  const page = await browser.newPage({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  const member = {
    id: 'test-shop',
    name: 'Test Shop',
    userId: 'staff',
    staffName: 'Test Staff',
    username: 'staff',
    accessLevel: 3,
    rank: 3,
    role: 'manager',
  };
  let restored = false;
  let requests = 0;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1') return route.continue();
    if (url.pathname.endsWith('/list_business_shops') || url.pathname.endsWith('/list_my_shops')) {
      requests++;
      if (!restored) return route.fulfill({ status: 503, json: { message: 'Unavailable' } });
      const staff = url.pathname.endsWith('/list_my_shops');
      return route.fulfill({ json: staff ? [member] : [{ id: member.id, name: member.name }] });
    }
    return route.fulfill({ status: 503, json: { message: 'Unavailable' } });
  });
  await page.addInitScript((member) => {
    for (const [key, id] of [
      ['printshopledger-business-auth', 'biz'],
      ['sb-wxggsackpbqyixkznpez-auth-token', member.userId],
    ]) {
      localStorage.setItem(
        key,
        JSON.stringify({
          access_token: 'sample',
          refresh_token: 'sample',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          user: { id, user_metadata: {} },
        }),
      );
    }
    localStorage.setItem('printshopledger-business-workspaces:biz:staff', JSON.stringify([member]));
  }, member);
  await page.goto('http://127.0.0.1:4173');
  await page.getByRole('button', { name: 'Retry workspace lookup' }).waitFor();
  await page.getByRole('button', { name: 'Continue offline' }).click();
  await page.locator('.sync-label').filter({ hasText: 'Offline' }).first().waitFor({ state: 'attached' });
  restored = true;
  await page.locator('.sync-label').filter({ hasText: 'Connected' }).first().waitFor({ state: 'attached' });
  assert(requests >= 4);
  await page.close();
}
