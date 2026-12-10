// Price lists (plans/wholesale-prices.md): the settings, an item's wholesale price, a customer on
// wholesale, a quotation for them on their list and its "Prices: Wholesale" line (local trial).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { fixture, id } from '../tests/pricing-fixture.mjs';
import { settingsSection } from './settings-navigation.mjs';
import { pick } from './pick.mjs';

const port = 4193;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
setTimeout(() => {
  console.error('Price lists check timed out');
  process.exit(1);
}, 240000).unref();
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}`)).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}`);
  const { ledger, settings } = fixture();
  ledger.services.push({
    ...ledger.services[3],
    id: id(50),
    description: 'Flyers',
    price: 10000,
    private: false,
    costing: undefined,
    listPrices: { wholesale: { price: 7000, min: 100 } },
  });
  ledger.customers[0] = { ...ledger.customers[0], priceList: 'wholesale' };
  settings.features = { 'Price lists': true };
  settings.priceLists = {
    lists: [{ id: 'wholesale', name: 'Wholesale', archived: false }],
    switchRank: 2,
    belowMinimum: 'retail',
  };
  await page.evaluate(
    async ({ ledger, settings }) => {
      localStorage.setItem(
        'printshopledger:branding:v1:local-trial',
        JSON.stringify({ settings, version: 1 }),
      );
      const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open('printshopledger-v1', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('ledgers');
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction('ledgers', 'readwrite');
        const st = tx.objectStore('ledgers');
        st.delete(IDBKeyRange.bound('local-trial|', 'local-trial|￿'));
        st.put({ ledger, pending: [] }, 'local-trial');
        tx.oncomplete = resolve;
        tx.onerror = reject;
      });
      db.close();
    },
    { ledger, settings },
  );
  await page.getByRole('button', { name: 'Explore demo' }).click();
  const nav = (name) =>
    page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();

  // Settings: the lists, who may switch and below a minimum, on Jobs & payments.
  await nav('Business Settings');
  await settingsSection(page, 'Jobs & payments');
  const lists = page.getByRole('group', { name: 'Price lists', exact: true });
  assert.equal(await lists.getByLabel('Price list 1 name').inputValue(), 'Wholesale');
  assert.equal(await lists.getByLabel("Who may change a sale's price list").inputValue(), '2');

  // An item's wholesale price.
  await nav('Services');
  await page
    .getByRole('row', { name: /Flyers/ })
    .getByRole('button', { name: 'Price lists', exact: true })
    .click();
  let d = page.getByRole('dialog', { name: 'Price lists: Flyers' });
  assert.match(await d.getByLabel('Wholesale price (₦)').inputValue(), /^70(\.00)?$/);
  await d.getByLabel('Wholesale price (₦)').fill('65');
  await d.getByRole('button', { name: 'Save', exact: true }).click();
  await d.waitFor({ state: 'detached' });

  // A quotation for the wholesale customer starts on their list.
  await nav('Quotations');
  await page.getByRole('button', { name: 'New quotation', exact: true }).click();
  d = page.getByRole('dialog', { name: 'New quotation' });
  await d.getByLabel('Customer', { exact: true }).fill('Book customer — 080template');
  assert.equal(await d.getByLabel('Prices', { exact: true }).inputValue(), 'wholesale');
  // Clicking into an editable dropdown highlights what it shows, so typing replaces it.
  await d.getByLabel('Prices', { exact: true }).focus();
  await d.getByLabel('Customer', { exact: true }).click();
  const picked = await d
    .getByLabel('Customer', { exact: true })
    .evaluate((el) => [el.selectionStart, el.selectionEnd, el.value.length]);
  assert.deepEqual(picked, [0, picked[2], picked[2]]);
  await page.keyboard.press('Escape');
  await pick(d, 'Service', { text: 'Flyers' });
  await d.getByLabel('Quantity', { exact: true }).fill('200');
  assert.match(await d.locator('.cart-total').innerText(), /₦13,000\.00/);
  // Below the list's minimum: retail.
  await d.getByLabel('Quantity', { exact: true }).fill('50');
  assert.match(await d.locator('.cart-total').innerText(), /₦5,000\.00/);
  // Switched to retail by someone allowed.
  await d.getByLabel('Prices', { exact: true }).selectOption('');
  await d.getByLabel('Quantity', { exact: true }).fill('200');
  assert.match(await d.locator('.cart-total').innerText(), /₦20,000\.00/);
  await d.getByLabel('Prices', { exact: true }).selectOption('wholesale');
  await d.getByRole('button', { name: 'Save quotation', exact: true }).click();
  await d.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'View', exact: true }).click();
  d = page.getByRole('dialog', { name: /Quotation Q-/ });
  assert.match(await d.innerText(), /Prices[\s\S]*Wholesale/);
  assert.match(await d.innerText(), /₦13,000\.00/);
  await d.getByRole('button', { name: 'Close', exact: true }).last().click();

  // The customer's list on their record.
  await nav('Customers');
  await page
    .getByRole('row', { name: /Book customer/ })
    .getByRole('button', { name: 'Edit', exact: true })
    .first()
    .click();
  d = page.getByRole('dialog', { name: 'Edit customer' });
  assert.equal(await d.getByLabel('Price list', { exact: true }).inputValue(), 'wholesale');
  await d.getByRole('button', { name: 'Cancel', exact: true }).click();

  assert.deepEqual(errors, []);
  console.log('Price lists passed');
} finally {
  await browser?.close();
  server.kill();
}
