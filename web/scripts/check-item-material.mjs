import { readCopy } from './local-copy.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { fixture } from '../tests/pricing-fixture.mjs';
const port = 4197;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
setTimeout(() => {
  console.error('Product edit check timed out');
  process.exit(1);
}, 240000).unref();
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}`)).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  });
  for (const mobile of [false, true]) {
    const context = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}`);
    const { ledger, settings } = fixture();
    delete ledger.pricing;
    settings.pricing = { enabled: false, templates: [] };
    settings.theme = mobile ? 'dark' : 'light';
    settings.primary = '#643248';
    settings.accent = '#c29a53';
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
          {
            const st = tx.objectStore('ledgers');
            st.delete(IDBKeyRange.bound('local-trial' + '|', 'local-trial' + '|\uffff'));
            st.put({ ledger, pending: [] }, 'local-trial');
          }
          tx.oncomplete = resolve;
          tx.onerror = reject;
        });
        db.close();
      },
      { ledger, settings },
    );
    await page.getByRole('button', { name: 'Explore demo' }).click();
    const nav = async (name) => {
      if (mobile) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
      }
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
    };
    await nav('Services');
    await page.getByRole('button', { name: 'Add service', exact: true }).click();
    let d = page.getByRole('dialog', { name: 'Add service', exact: true });
    await d.locator('input[name="description"]').fill('Inline stock test');
    await d.getByLabel('Price (₦)', { exact: true }).fill('250');
    await d.getByRole('combobox', { name: 'Base material', exact: true }).click();
    assert.deepEqual((await d.getByRole('option').allTextContents()).slice(0, 3), [
      'No material — service only',
      'A choice of materials…',
      'Create base material',
    ]);
    await d.getByRole('option', { name: 'Create base material', exact: true }).click();
    await d.getByLabel('Material opening stock', { exact: true }).fill('10');
    await d.getByLabel('Material minimum stock', { exact: true }).fill('2');
    await d.getByRole('button', { name: 'Save service', exact: true }).click();
    await d.waitFor({ state: 'hidden' });
    let state = await readCopy(page, 'local-trial');
    const service = state.ledger.services.find((s) => s.description === 'Inline stock test');
    assert.ok(service.materialId);
    const materialId = service.materialId;
    assert.equal(state.ledger.materials.find((m) => m.id === materialId).available, 10);
    const row = page.getByRole('row').filter({ hasText: 'Inline stock test' });
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    d = page.getByRole('dialog', { name: 'Edit service', exact: true });
    await d.locator('summary', { hasText: 'Stock & materials' }).click();
    await d.getByRole('button', { name: 'Edit base material', exact: true }).click();
    await d.getByLabel('Material name', { exact: true }).fill('Inline material updated');
    await d.getByLabel('Material stock change', { exact: true }).selectOption('add');
    await d.getByLabel('Material stock quantity', { exact: true }).fill('5');
    await d.getByLabel('Material stock reason', { exact: true }).fill('Restocking');
    await d.getByRole('button', { name: 'Save service', exact: true }).click();
    await d.waitFor({ state: 'hidden' });
    state = await readCopy(page, 'local-trial');
    const material = state.ledger.materials.find((m) => m.id === materialId);
    assert.equal(material.available, 15);
    assert.equal(material.name, 'Inline material updated');
    await page.reload();
    await page.getByRole('button', { name: 'Explore demo' }).click();
    await nav('Services');
    await page.getByRole('row').filter({ hasText: 'Inline stock test' }).waitFor();
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    d = page.getByRole('dialog', { name: 'Edit service', exact: true });
    await d.locator('summary', { hasText: 'Stock & materials' }).click();
    await d.getByRole('button', { name: 'Edit base material', exact: true }).click();
    await d.getByLabel('Material name', { exact: true }).fill('Must not save');
    await d.getByRole('button', { name: 'Cancel', exact: true }).click();
    state = await readCopy(page, 'local-trial');
    assert.equal(state.ledger.materials.find((m) => m.id === materialId).name, 'Inline material updated');
    // Cost methods (audit C1–C3, owner's decisions 26 Dec): a new item with a material starts as
    // Material cost only; its material's cost price can be set here; changing the method keeps the
    // total, and a change that moves it must be confirmed.
    const costed = () => readCopy(page, 'local-trial').then((s) => s.ledger);
    await page
      .getByRole('row')
      .filter({ hasText: 'Inline stock test' })
      .getByRole('button', { name: 'Edit', exact: true })
      .click();
    d = page.getByRole('dialog', { name: 'Edit service', exact: true });
    await d.locator('summary', { hasText: 'Cost' }).click();
    assert.equal(await d.getByLabel('Material cost only').isChecked(), true);
    await d.getByLabel('Material cost price', { exact: true }).fill('10');
    await d.getByRole('button', { name: 'Save service', exact: true }).click();
    await d.waitFor({ state: 'hidden' });
    let l = await costed();
    let m = l.materials.find((x) => x.id === materialId);
    assert.equal(m.costPrice, 1000);
    assert.equal(m.ownCostOnly, true);
    assert.equal(l.services.find((x) => x.description === 'Inline stock test').costing ?? null, null);
    await page
      .getByRole('row')
      .filter({ hasText: 'Inline stock test' })
      .getByRole('button', { name: 'Edit', exact: true })
      .click();
    d = page.getByRole('dialog', { name: 'Edit service', exact: true });
    await d.locator('summary', { hasText: 'Cost' }).click();
    await d.getByLabel('Material + additional cost').check();
    await d.getByLabel('Cost amount', { exact: true }).fill('15');
    await d.getByRole('button', { name: 'Save service', exact: true }).click();
    await d.waitFor({ state: 'hidden' });
    l = await costed();
    let costing = l.services.find((x) => x.description === 'Inline stock test').costing;
    assert.equal(costing.amount, 1500);
    assert.equal(costing.basis, 'own');
    // To a fixed total: ₦25 stays ₦25.
    await page
      .getByRole('row')
      .filter({ hasText: 'Inline stock test' })
      .getByRole('button', { name: 'Edit', exact: true })
      .click();
    d = page.getByRole('dialog', { name: 'Edit service', exact: true });
    await d.locator('summary', { hasText: 'Cost' }).click();
    await d.getByLabel('Fixed total cost').check();
    assert.equal(await d.getByLabel('Cost amount', { exact: true }).inputValue(), '25.00');
    // Material cost only would move it to ₦10: saving asks for a confirmation first.
    await d.getByLabel('Material cost only').check();
    await d.getByRole('button', { name: 'Save service', exact: true }).click();
    await d
      .getByRole('alert')
      .filter({ hasText: 'Confirm the change to the estimated cost' })
      .first()
      .waitFor();
    await d.getByText(/The estimated cost changes from ₦25\.00 to ₦10\.00/).click();
    await d.getByRole('button', { name: 'Save service', exact: true }).click();
    await d.waitFor({ state: 'hidden' });
    l = await costed();
    costing = l.services.find((x) => x.description === 'Inline stock test').costing;
    assert.equal(costing?.amount ?? null, null);
    const open = async (name) => {
      await page
        .getByRole('row')
        .filter({ hasText: name })
        .getByRole('button', { name: 'Edit', exact: true })
        .click();
      d = page.getByRole('dialog', { name: 'Edit service', exact: true });
      await d.locator('summary', { hasText: 'Cost' }).click();
    };
    const save = async () => {
      await d.getByRole('button', { name: 'Save service', exact: true }).click();
      await d.waitFor({ state: 'hidden' });
      return costed();
    };
    // Material cost only → Fixed total starts from the material's cost, with nothing typed here; going
    // round the methods and back ends where it started.
    await open('Inline stock test');
    await d.getByLabel('Fixed total cost').check();
    assert.equal(await d.getByLabel('Cost amount', { exact: true }).inputValue(), '10.00');
    await d.getByLabel('Material + additional cost').check();
    await d.getByLabel('Material cost only').check();
    assert.equal(await d.getByText(/I want this change/).count(), 0);
    // A bulk price is kept exactly: ₦5,000 for 1,500, and opening it again shows and keeps the same.
    await d.getByLabel('Material cost price', { exact: true }).fill('5000');
    await d.getByLabel('Material cost price for how many units', { exact: true }).fill('1500');
    l = await save();
    const bulk = l.materials.find((x) => x.id === materialId).costPrice;
    assert.ok(Math.abs(bulk * 1500 - 500000) < 1e-4, String(bulk));
    await open('Inline stock test');
    assert.match(await d.getByLabel('Material cost price', { exact: true }).inputValue(), /^\d[\d,.]*$/);
    // The formula name is its own section, apart from the cost: suggested, accepted, then saved alone.
    assert.equal(await d.getByLabel('Formula name', { exact: true }).count(), 1);
    await d.locator('summary', { hasText: 'Pricing Templates' }).click();
    await d.getByRole('button', { name: 'Use inline_stock_test', exact: true }).click();
    assert.equal(await d.getByLabel('Formula name', { exact: true }).inputValue(), 'inline_stock_test');
    await page.screenshot({ path: `/tmp/formula-name-${mobile ? 'mobile' : 'desktop'}.png` });
    l = await save();
    assert.equal(l.materials.find((x) => x.id === materialId).costPrice, bulk);
    assert.deepEqual(l.services.find((x) => x.description === 'Inline stock test').costing, {
      key: 'inline_stock_test',
    });
    // A name in use says whose it is, and is not saved.
    await page.getByRole('button', { name: 'Add service', exact: true }).click();
    d = page.getByRole('dialog', { name: 'Add service', exact: true });
    await d.locator('input[name="description"]').fill('Second item');
    await d.getByLabel('Price (₦)', { exact: true }).fill('100');
    await d.locator('summary', { hasText: 'Pricing Templates' }).click();
    await d.getByLabel('Formula name', { exact: true }).fill('inline_stock_test');
    await d.getByText('already used by Inline stock test').waitFor();
    await d.getByRole('button', { name: 'Use second_item', exact: true }).click();
    // A cost that isn't known does not stop the item being saved and sold.
    l = await save();
    assert.deepEqual(l.services.find((x) => x.description === 'Second item').costing, { key: 'second_item' });
    assert.deepEqual(errors, []);
    await page.screenshot({
      path: `/tmp/item-material-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    // Hidden amounts also hide the cost editor. Saving an unrelated edit must keep the bulk cost.
    await page.evaluate(() => localStorage.setItem('printshopledger:hide-amounts', '1'));
    await page.reload();
    await page.getByRole('button', { name: 'Explore demo' }).click();
    await nav('Services');
    assert.equal(await page.locator('html[data-hide-amounts]').count(), 1);
    await page
      .getByRole('row')
      .filter({ hasText: 'Inline stock test' })
      .getByRole('button', { name: 'Edit', exact: true })
      .click();
    d = page.getByRole('dialog', { name: 'Edit service', exact: true });
    await d.waitFor();
    assert.equal(await d.getByLabel('Material cost price', { exact: true }).count(), 0);
    assert.equal(await d.locator('summary strong', { hasText: /^Cost$/ }).count(), 0);
    await d.locator('input[name="description"]').fill('Inline stock renamed');
    l = await save();
    assert.equal(l.materials.find((x) => x.id === materialId).costPrice, bulk);
    assert.deepEqual(l.services.find((x) => x.description === 'Inline stock renamed').costing, {
      key: 'inline_stock_test',
    });
    await context.close();
    console.log(`Item material passed: ${mobile ? 'phone, dark theme' : 'desktop, light theme'}`);
  }
} catch (error) {
  if (browser)
    for (const context of browser.contexts())
      for (const page of context.pages()) {
        console.error('Current dialogs:', await page.getByRole('dialog').allTextContents());
        await page.screenshot({ path: '/tmp/item-material-failure.png', fullPage: true }).catch(() => {});
      }
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
