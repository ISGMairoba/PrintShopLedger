// Price lists (plans/wholesale-prices.md): the settings, an item's wholesale price, a customer on
// wholesale, a quotation for them on their list and its "Prices: Wholesale" line; partners' low stock
// on the Dashboard, the Customers badge, Reports → Partners and partner stock on Stock → Count (local trial).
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
    id: id(82),
    description: 'Cutting',
    customPrice: true,
    private: false,
    costing: undefined,
    price: 0,
  });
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
  // Partners (step 5): jotters kept for the book customer, below their refill point.
  ledger.services.push({
    ...ledger.services[3],
    id: id(51),
    description: 'Jotters',
    price: 50000,
    private: false,
    costing: { amount: 30000, per: 1 },
    production: { partnerOf: id(2), materialsAt: 'production' },
  });
  ledger.partnerItems = [
    {
      id: id(51),
      customerId: id(2),
      agreedStock: 200,
      refillAt: 80,
      batchSize: 250,
      endRule: 'partnerPays',
      collectRule: 'together',
      refillPrompt: 'ask',
      notes: '',
      design: 1,
      onHand: 50,
      status: 'active',
      version: 1,
      createdAt: '2026-11-01T08:00:00Z',
      moves: [{ kind: 'set', quantity: 50, reason: 'Opening', onHand: 50, at: '2026-11-01T08:00:00Z' }],
    },
  ];
  settings.features = { 'Price lists': true, Partners: true };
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

  await nav('Partners');
  await page.getByRole('button', { name: 'Add partner price' }).click();
  d = page.getByRole('dialog', { name: 'Add partner price' });
  await d.getByRole('combobox', { name: 'Partner', exact: true }).fill('Book');
  await d.getByRole('combobox', { name: 'Item', exact: true }).fill('Books');
  await d.getByRole('combobox', { name: 'Item', exact: true }).blur();
  await d.getByLabel('Batch size', { exact: true }).fill('100');
  await d.getByText('Normal selling price').waitFor();
  assert.match(await d.innerText(), /per unit · .* for 100/);
  await d.getByLabel('Fixed price per unit (₦)').fill('350');
  await d.getByRole('button', { name: 'Save price' }).click();
  await d.waitFor({ state: 'detached' });
  await page.getByText('₦350.00 per unit').waitFor();
  await page.getByRole('button', { name: 'Add partner price' }).click();
  d = page.getByRole('dialog', { name: 'Add partner price' });
  await d.getByRole('combobox', { name: 'Partner', exact: true }).fill('Book');
  await d.getByRole('combobox', { name: 'Item', exact: true }).fill('Cutting');
  await d.getByLabel('Fixed price per unit (₦)').fill('250');
  await d.getByRole('button', { name: 'Save price' }).click();
  await d.waitFor({ state: 'detached' });
  await page.getByText('₦250.00 per unit').waitFor();

  await nav('Counter');
  await page.getByRole('button', { name: 'Add job', exact: true }).click();
  d = page.getByRole('dialog', { name: 'Add job' });
  const cust = d.getByRole('combobox', { name: 'Customer name or phone' });
  const svc = d.getByRole('combobox', { name: 'Service', exact: true });
  await cust.fill('Book');
  await svc.fill('Books');
  await svc.blur();
  await d.getByLabel('Number of books', { exact: true }).fill('50');
  await d.getByText(/Partner price · ₦350.00/).waitFor();
  assert.match(await d.locator('.template-breakdown').innerText(), /₦17,500\.00[\s\S]*₦350\.00 per/);
  await d.getByLabel(/^Sheets per book/).fill('30');
  await d.getByText(/Partner price ·/).waitFor({ state: 'hidden' });
  await svc.fill('Cutting');
  await svc.blur();
  await d.getByLabel('Job description', { exact: true }).fill('Cutting');
  await d.getByLabel('Quantity', { exact: true }).fill('2');
  await d.getByText(/Partner price · ₦250.00/).waitFor();
  assert.match(await d.innerText(), /Total: ₦500\.00/);
  await cust.fill('');
  await cust.blur();
  await d.getByText(/Partner price ·/).waitFor({ state: 'hidden' });
  await d.getByLabel('Price per item (₦)', { exact: true }).waitFor();
  await d.getByRole('button', { name: 'Cancel', exact: true }).click();
  // Partners: the Dashboard's low stock, the Customers badge, Reports → Partners and the Count page.
  await nav('Dashboard');
  await page.getByText('Partner stock below its refill point: 1 item.').waitFor();
  await nav('Customers');
  const row = page.getByRole('row', { name: /Book customer/ });
  await row.getByText('Partner', { exact: true }).waitFor();
  await row.getByText('Wholesale', { exact: true }).waitFor();
  await nav('Reports');
  await page.getByRole('tab', { name: 'Partners', exact: true }).click();
  const partnerTable = page.getByRole('table', { name: 'Partner items' });
  await partnerTable.getByText('Jotters').waitFor();
  assert.match(await partnerTable.innerText(), /50 \/ 200/);
  await nav('Materials');
  await page.getByRole('button', { name: 'Count', exact: true }).click();
  const partnerCount = page.getByRole('region', { name: 'Partner stock' });
  await partnerCount.getByLabel('Counted Book customer: Jotters').fill('48');
  await partnerCount.getByRole('button', { name: 'Save partner counts (1)' }).click();
  try {
    await partnerCount.getByRole('cell', { name: '48', exact: true }).waitFor();
  } catch (cause) {
    const alerts = await page.locator('[role=alert], [role=status]').allInnerTexts();
    throw Error(`Partner count not saved: ${alerts.join(' | ')}`, { cause });
  }

  assert.deepEqual(errors, []);
  console.log('Price lists and partners passed');
} finally {
  await browser?.close();
  server.kill();
}
