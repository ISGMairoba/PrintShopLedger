import { settingsSection } from './settings-navigation.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { pick, pickedValue, pickOptions } from './pick.mjs';
import { choose } from './choose.mjs';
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
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4179', '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch('http://127.0.0.1:4179')).ok) break;
    } catch {}
    await delay(100);
  }
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {}),
  });
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
      serviceWorkers: 'block',
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://127.0.0.1:4179');
    await page.getByRole('button', { name: 'Explore demo' }).click();
    const nav = async (name) => {
      if (mobile) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await delay(200);
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
      }
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
    };
    await nav('Business Settings');
    await page.getByLabel('Business name', { exact: true }).fill('Mairoba Studio');
    await page.getByLabel('Address', { exact: true }).fill('Kano, Nigeria');
    await page.getByLabel('Phone / WhatsApp numbers', { exact: true }).fill('08011112222');
    await page.getByLabel('Email', { exact: true }).fill('studio@example.com');
    await page.getByLabel('Website', { exact: true }).fill('https://example.com');
    await settingsSection(page, 'Receipts');
    await page.getByLabel('Receipt footer', { exact: true }).fill('Thank you from Mairoba.');
    // Receipt printer and full-page receipts are set separately.
    await page.getByRole('button', { name: 'Full page (A4 / A5)', exact: true }).click();
    await page.getByLabel('Receipt footer', { exact: true }).fill('Thank you from Mairoba.');
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 300;
      canvas.height = 120;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#235488';
      ctx.fillRect(0, 0, 300, 120);
      return canvas.toDataURL('image/png');
    });
    await settingsSection(page, /Profile & logo/);
    await page.getByLabel('Upload logo', { exact: true }).setInputFiles({
      name: 'brand.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png.split(',')[1], 'base64'),
    });
    await page.getByAltText('Business logo preview').waitFor();
    const ratio = await page
      .getByAltText('Business logo preview')
      .evaluate((img) => img.naturalWidth / img.naturalHeight);
    assert.equal(ratio, 2.5, 'Logo proportions preserved');
    assert.ok((await page.locator('.logo-palette button').count()) > 0);
    // Exercise independent artwork, usage selection, and persistence on both viewport sizes.
    const darkPng = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 300;
      canvas.height = 120;
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, 300, 120);
      return canvas.toDataURL('image/png');
    });
    await page.getByLabel('Layout to edit', { exact: true }).selectOption('horizontal');
    for (const [mode, data] of [
      ['light', png],
      ['dark', darkPng],
    ]) {
      await page.getByLabel('Upload ' + mode + ' background version', { exact: true }).setInputFiles({
        name: mode + '.png',
        mimeType: 'image/png',
        buffer: Buffer.from(data.split(',')[1], 'base64'),
      });
      await page.getByAltText('Horizontal · label beside for ' + mode + ' backgrounds').waitFor();
    }
    await page.getByLabel('Browser tab icon', { exact: true }).selectOption('horizontal');
    await settingsSection(page, /Receipts/);
    await page.getByRole('button', { name: 'Receipt printer (80 mm / 58 mm)', exact: true }).click();
    await page.getByLabel('Logo for this document size', { exact: true }).selectOption('complete');
    await page.getByRole('button', { name: 'Full page (A4 / A5)', exact: true }).click();
    await page.getByLabel('Logo for this document size', { exact: true }).selectOption('horizontal');
    await settingsSection(page, /Dropdowns & workflow/);
    await page.getByLabel('Expense categories', { exact: true }).fill('Materials\nFinishing supplies\nOther');
    await page.getByLabel('Job sources', { exact: true }).fill('Instagram DM\nWhatsApp');
    await page.getByLabel('Stock reasons', { exact: true }).fill('Weekly restock\nStock Count Correction');
    await page.getByLabel('Material units', { exact: true }).fill('sheet\nbox');
    // A saved workflow: Design and Approval to start with, then Finishing; items follow it.
    await page.getByRole('button', { name: 'Add workflow', exact: true }).click();
    const flow = page.getByRole('dialog', { name: 'Add workflow' });
    await flow.getByLabel('Workflow name', { exact: true }).fill('Studio');
    await flow.getByRole('button', { name: 'Add step', exact: true }).click();
    await flow.getByLabel('Studio: step 3 name', { exact: true }).fill('Finishing');
    await flow.getByLabel('Studio: Finishing time', { exact: true }).fill('30');
    await flow.getByLabel('Studio: Finishing unit', { exact: true }).selectOption('m');
    await flow.getByRole('button', { name: 'Save steps', exact: true }).click();
    await flow.waitFor({ state: 'detached' });
    await page.locator('li.workflow-row', { hasText: 'Studio' }).waitFor();
    await choose(page, 'Usual steps', 'Studio');
    await settingsSection(page, /Profile & logo/);
    await page.getByLabel('Email', { exact: true }).fill('invalid');
    await page.getByRole('button', { name: 'Save logo', exact: true }).click();
    await page.getByText('Logo saved.', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), 'invalid');
    await page.getByLabel('Email', { exact: true }).fill('studio@example.com');
    await settingsSection(page, /Appearance/);
    await page.getByLabel('Primary color', { exact: true }).fill('#f4d945');
    await page.getByLabel('Accent color', { exact: true }).fill('#235488');
    await page.getByLabel('Business default theme', { exact: true }).selectOption('dark');
    await page.getByRole('button', { name: 'Save business settings', exact: true }).click();
    await page.getByText('Business settings saved.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    assert.equal(
      await page
        .getByRole('button', { name: 'Save business settings', exact: true })
        .evaluate((el) => getComputedStyle(el).color),
      'rgb(0, 0, 0)',
      'Light brand color has readable dark button text',
    );
    if (!mobile) {
      assert.equal(await page.locator('.sidebar-business-logo').count(), 1);
      assert.equal(await page.locator('.sidebar-business-logo').getAttribute('src'), darkPng);
    }
    assert.equal(await page.locator('link[rel="icon"]').getAttribute('href'), darkPng);
    await page.reload();
    await page.getByRole('button', { name: 'Explore demo' }).click();
    await nav('Business Settings');
    assert.equal(await page.getByLabel('Business name', { exact: true }).inputValue(), 'Mairoba Studio');
    assert.equal(await page.getByLabel('Address', { exact: true }).inputValue(), 'Kano, Nigeria');
    assert.equal(await page.getByAltText('Business logo preview').count(), 1);
    await page.getByLabel('Layout to edit', { exact: true }).selectOption('horizontal');
    assert.equal(
      await page.getByAltText('Horizontal · label beside for dark backgrounds').getAttribute('src'),
      darkPng,
    );
    await settingsSection(page, /Receipts/);
    assert.equal(
      await page.getByLabel('Logo for this document size', { exact: true }).inputValue(),
      'complete',
    );
    await page.getByRole('button', { name: 'Full page (A4 / A5)', exact: true }).click();
    assert.equal(
      await page.getByLabel('Logo for this document size', { exact: true }).inputValue(),
      'horizontal',
    );
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    await settingsSection(page, /Corrections/);
    await page.getByLabel('Recent jobs window (days)').fill('14');
    await page.getByRole('button', { name: 'Save correction settings', exact: true }).click();
    await page.getByText('Correction settings saved.', { exact: true }).waitFor();
    await settingsSection(page, /Page access/);
    assert.equal(
      await page.getByLabel('Cashier access to Sale Adjustments', { exact: true }).isDisabled(),
      true,
    );
    assert.equal(
      await page.getByLabel('Cashier access to Business Settings', { exact: true }).isDisabled(),
      true,
    );
    // Every page is listed, and Business Settings can be given to Manager with chosen tabs.
    await page.getByLabel('Admin access to Quotations', { exact: true }).uncheck();
    await page.getByLabel('Manager access to Business Settings', { exact: true }).check();
    await page.getByLabel('Manager access to the Receipts tab', { exact: true }).uncheck();
    await page.getByLabel('Manager access to Jobs', { exact: true }).uncheck();
    assert.equal(await page.getByLabel('Cashier access to My Account', { exact: true }).isDisabled(), true);
    await page.getByLabel('Cashier access to Jobs', { exact: true }).check();
    await page.getByLabel('Admin access to Payments', { exact: true }).uncheck();
    await page.getByRole('button', { name: 'Save page access', exact: true }).click();
    await page.getByText('Page access saved.', { exact: true }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'Explore demo' }).click();
    await nav('Business Settings');
    await settingsSection(page, /Corrections/);
    assert.equal(await page.getByLabel('Recent jobs window (days)').inputValue(), '14');
    await settingsSection(page, /Page access/);
    assert.equal(await page.getByLabel('Cashier access to Jobs', { exact: true }).isChecked(), true);
    assert.equal(await page.getByLabel('Admin access to Payments', { exact: true }).isChecked(), false);
    assert.equal(await page.getByLabel('Manager access to Jobs', { exact: true }).isChecked(), false);
    assert.equal(await page.getByLabel('Admin access to Quotations', { exact: true }).isChecked(), false);
    assert.equal(
      await page.getByLabel('Manager access to Business Settings', { exact: true }).isChecked(),
      true,
    );
    assert.equal(
      await page.getByLabel('Manager access to the Receipts tab', { exact: true }).isChecked(),
      false,
    );
    assert.equal(
      await page.getByLabel('Manager access to the Appearance tab', { exact: true }).isChecked(),
      true,
    );
    await nav('My Account');
    await page.getByLabel('Appearance on this device', { exact: true }).selectOption('light');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    assert.equal(await page.locator('link[rel="icon"]').getAttribute('href'), png);
    await page.reload();
    await page.getByRole('button', { name: 'Explore demo' }).click();
    await nav('My Account');
    assert.equal(await page.getByLabel('Appearance on this device', { exact: true }).inputValue(), 'light');
    await page.getByLabel('Appearance on this device', { exact: true }).selectOption('business');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    await nav('Services');
    await page.getByRole('button', { name: 'Add service', exact: true }).click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('Service description').fill('Cap pressing');
    await dialog.getByLabel('Price (₦)').fill('45000');
    await dialog.getByRole('button', { name: 'Save service', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await nav('Counter');
    await page.getByRole('button', { name: 'Add job', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Add job' });
    await dialog.getByRole('button', { name: 'Add new customer', exact: true }).click();
    let customer = page.getByRole('dialog', { name: 'Add customer' });
    await customer.getByLabel('Full name').fill('Branding Customer');
    await customer.getByLabel('Phone number').fill('08022223333');
    await customer.getByRole('button', { name: 'Save customer', exact: true }).click();
    await customer.waitFor({ state: 'detached' });
    await pick(dialog, 'Service', { index: 0 });
    await dialog.getByLabel('Job description').fill('Client cap');
    assert.equal(
      await dialog.getByLabel('Job received through', { exact: true }).inputValue(),
      'Instagram DM',
    );
    await choose(dialog, 'Payment method', 'Transfer');
    await dialog.getByLabel('Money received (₦)').fill('5000');
    await dialog.getByRole('button', { name: 'Complete checkout', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    const receipt = page.getByRole('dialog');
    await receipt.getByText('Thank you from Mairoba.', { exact: true }).waitFor();
    assert.ok((await receipt.innerText()).includes('Kano, Nigeria'));
    assert.ok((await receipt.innerText()).includes('Paid now (Transfer)'));
    assert.ok((await receipt.innerText()).includes('Instagram DM'));
    assert.equal(await receipt.getByAltText('Business logo', { exact: true }).count(), 1);
    assert.equal(await receipt.getByAltText('Business logo', { exact: true }).getAttribute('src'), png);
    assert.equal(
      await receipt.locator('.receipt-sheet').evaluate((el) => getComputedStyle(el).backgroundColor),
      'rgb(255, 255, 255)',
    );
    const waiting = page.waitForEvent('download');
    await receipt.getByRole('button', { name: 'Download', exact: true }).click();
    await receipt.getByRole('button', { name: 'PDF (A4)', exact: true }).click();
    const download = await waiting;
    const bytes = await readFile(await download.path());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    assert.ok(bytes.toString().includes('/Subtype /Image'), 'PDF contains the business logo');
    await receipt.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Next: Design', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Confirm next action', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Next: Approval', exact: true }).waitFor();
    await nav('Business Settings');
    await settingsSection(page, /Dropdowns & workflow/);
    // Changing the usual steps leaves jobs already sold on theirs.
    await choose(page, 'Usual steps', 'Added');
    await page.getByRole('button', { name: 'Save business settings', exact: true }).click();
    await page.getByText('Business settings saved.', { exact: true }).waitFor();
    await nav('Counter');
    await page.getByRole('button', { name: 'Next: Approval', exact: true }).waitFor();
    await (await openMore(page)).getByRole('button', { name: 'Receipts', exact: true }).click();
    await page.getByRole('button', { name: 'Receipt', exact: true }).click();
    await page.getByRole('dialog').getByText('Paid now (Transfer)', { exact: false }).waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await nav('Expenses');
    await page.getByRole('button', { name: 'Add expense', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Description', { exact: true }).fill('Category test');
    await dialog.getByLabel('Total cost (₦)', { exact: true }).fill('100');
    await dialog.getByLabel('Category', { exact: true }).fill('Not configured');
    await dialog.getByRole('button', { name: 'Save expense', exact: true }).click();
    await dialog.getByRole('alert').filter({ hasText: 'Choose a category from the list.' }).waitFor();
    await dialog.getByRole('button', { name: 'Show category options' }).click();
    await dialog.getByRole('option', { name: 'Finishing supplies', exact: true }).click();
    assert.equal(await dialog.getByLabel('Category', { exact: true }).inputValue(), 'Finishing supplies');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await nav('Materials');
    await page.getByRole('button', { name: 'Add material', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Measurement unit', { exact: true }).fill('box');
    await dialog.getByRole('option', { name: 'box', exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'No horizontal scrolling',
    );
    assert.deepEqual(errors, []);
    await page.screenshot({
      path: mobile ? '/tmp/business-branding-mobile.png' : '/tmp/business-branding-desktop.png',
      fullPage: true,
    });
    await page.close();
  }
  console.log(
    'Business branding passed desktop/mobile: profile persistence, proportional logo upload, palette suggestions, contrast, business/personal themes and branded receipt/PDF, payment methods without accounts, dropdowns and saved job workflows.',
  );
} finally {
  await browser?.close();
  server.kill();
}
