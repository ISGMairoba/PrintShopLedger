// Quotations: create, edit, view and turn into an order through checkout (local trial).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { pick, pickedValue, pickOptions } from './pick.mjs';

const port = 4182;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
// Never hold up CI: a stuck browser step fails the check instead.
setTimeout(() => {
  console.error('Quotations check timed out');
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
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A desktop test browser: no phone share sheet, and WhatsApp links are recorded, not opened.
  await page.addInitScript(() => {
    delete Navigator.prototype.share;
    delete Navigator.prototype.canShare;
    window.__opened = [];
    window.open = (url) => {
      window.__opened.push(String(url));
      return null;
    };
  });
  await page.goto(`http://127.0.0.1:${port}`);
  await page.getByRole('button', { name: 'Explore demo' }).click();
  const menu = page.getByRole('navigation', { name: 'Main' });
  const nav = (name) => menu.getByRole('button', { name, exact: true }).click();

  // A service to quote for.
  await nav('Services');
  await page.getByRole('button', { name: 'Add service', exact: true }).click();
  let d = page.getByRole('dialog');
  await d.getByLabel('Service description').fill('Design');
  await d.getByLabel('Price (₦)').fill('10000');
  await d.getByRole('button', { name: 'Save service', exact: true }).click();
  await d.waitFor({ state: 'detached' });

  // New quotation for someone who is not a saved customer.
  await nav('Quotations');
  assert.equal(await page.getByRole('heading', { level: 1 }).innerText(), 'Quotations');
  await page.getByRole('button', { name: 'New quotation', exact: true }).click();
  d = page.getByRole('dialog', { name: 'New quotation' });
  await d.getByLabel('Customer', { exact: true }).fill('Bello Stores');
  await d.getByLabel('Phone').fill('080333');
  await pick(d, 'Service', { label: 'Design — ₦10,000.00' });
  assert.equal(await d.getByLabel('Description').inputValue(), 'Design');
  await d.getByLabel('Quantity', { exact: true }).fill('2');
  assert.match(await d.locator('.cart-total').innerText(), /₦20,000\.00/);
  await d
    .getByLabel('Quotation terms & conditions', { exact: true })
    .fill('Quote terms: deposit before production.');
  await d.getByRole('button', { name: 'Save quotation', exact: true }).click();
  await d.waitFor({ state: 'detached' });
  assert.match(await page.locator('table').innerText(), /Bello Stores[\s\S]*₦20,000\.00[\s\S]*Open/);

  // Edit it directly.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  d = page.getByRole('dialog', { name: /Edit quotation Q-/ });
  assert.equal(
    await d.getByLabel('Quotation terms & conditions', { exact: true }).inputValue(),
    'Quote terms: deposit before production.',
  );
  await d.getByLabel('Quantity', { exact: true }).fill('3');
  await d.getByRole('button', { name: 'Save quotation', exact: true }).click();
  await d.waitFor({ state: 'detached' });
  assert.match(await page.locator('table').innerText(), /₦30,000\.00/);

  // View, then download it, as receipts do: Download → a PDF or a picture in each size.
  await page.getByRole('button', { name: 'View', exact: true }).click();
  d = page.getByRole('dialog', { name: /Quotation Q-/ });
  for (const [button, name] of [
    ['PDF (A4)', /^Quotation-Q-[0-9A-F]{8}\.pdf$/],
    ['PDF (80mm)', /^Quotation-Q-[0-9A-F]{8}-80mm\.pdf$/],
    ['Picture (A5)', /^Quotation-Q-[0-9A-F]{8}-A5\.png$/],
  ]) {
    await d.getByRole('button', { name: 'Download', exact: true }).click();
    const waiting = page.waitForEvent('download');
    await d
      .getByRole('group', { name: 'Download' })
      .getByRole('button', { name: button, exact: true })
      .click();
    assert.match((await waiting).suggestedFilename(), name);
  }
  // Print offers the printer in Print Settings and the print page.
  await d.getByRole('button', { name: 'Print', exact: true }).click();
  await d.getByRole('group', { name: 'Print' }).getByRole('button', { name: 'Open print page' }).waitFor();
  await d.getByRole('button', { name: 'Print', exact: true }).click();

  // Share: without a phone share sheet, the PDF downloads and WhatsApp opens with the message.
  // A desktop browser has no share sheet; record the WhatsApp link instead of opening a window.
  const shared = page.waitForEvent('download');
  await d.getByRole('button', { name: 'Share', exact: true }).click();
  await d.getByRole('group', { name: 'Share' }).getByRole('button', { name: 'PDF', exact: true }).click();
  // Share asks where to: WhatsApp (the only choice on a desktop without a share sheet).
  await page
    .getByRole('dialog', { name: 'Share' })
    .getByRole('button', { name: /^WhatsApp/ })
    .click();
  const sharedFile = await shared.catch(async (cause) => {
    console.error('Share did not download. Dialog says:', await d.innerText());
    console.error('Opened:', await page.evaluate(() => window.__opened));
    throw cause;
  });
  assert.match(sharedFile.suggestedFilename(), /^Quotation-Q-[0-9A-F]{8}\.pdf$/);
  await page.waitForFunction(() => window.__opened.length > 0);
  assert.match(await page.evaluate(() => window.__opened[0]), /^https:\/\/wa\.me\/\?text=Hello%20Bello/);
  // Or as text, for clients who will not open a file.
  await d.getByRole('button', { name: 'Share', exact: true }).click();
  await d.getByRole('group', { name: 'Share' }).getByRole('button', { name: 'Text', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Share' })
    .getByRole('button', { name: /^WhatsApp/ })
    .click();
  await page.waitForFunction(() => window.__opened.length > 1);
  assert.match(
    decodeURIComponent(await page.evaluate(() => window.__opened[1])),
    /\*Quotation Q-[0-9A-F]{8}\*[\s\S]*\*Design: ₦30,000\.00\*[\s\S]*\*Total: ₦30,000\.00\*/,
  );

  // Create the order: checkout opens filled from the quote.
  await d.getByRole('button', { name: 'Create job', exact: true }).click();
  d = page.getByRole('dialog', { name: 'Add job' });
  await d.getByText(/From quotation Q-/).waitFor();
  assert.equal(await d.locator('.cart-line').count(), 1);
  assert.equal(await d.getByLabel('Quantity', { exact: true }).inputValue(), '3');
  await d.getByRole('button', { name: 'Add new customer', exact: true }).click();
  const cd = page.getByRole('dialog', { name: 'Add customer' });
  // The quotation's name and phone are filled in.
  assert.equal(await cd.getByLabel('Full name').inputValue(), 'Bello Stores');
  assert.equal(await cd.getByLabel('Phone number').inputValue(), '080333');
  await cd.getByRole('button', { name: 'Save customer', exact: true }).click();
  await cd.waitFor({ state: 'detached' });
  await d.getByRole('button', { name: 'Complete checkout', exact: true }).click();
  await d.waitFor({ state: 'detached' });
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByLabel('Quotation status').selectOption('converted');
  assert.match(await page.locator('table').innerText(), /Bello Stores[\s\S]*Converted/);
  await nav('Jobs');
  assert.match(await page.locator('table').innerText(), /Design[\s\S]*Bello Stores/);
  // A new order can become a quotation. Back preserves the order without recording it.
  await nav('Counter');
  await page.getByRole('button', { name: 'Add job', exact: true }).click();
  const order = page.getByRole('dialog', { name: 'Add job' });
  const asQuote = order.getByRole('button', { name: 'Save as quote' });
  const review = page.getByRole('dialog', { name: 'New quotation' });
  await pick(order.locator('.cart-line').first(), 'Service', { index: 0 });
  await order.getByLabel('Job description').fill('Quote only artwork');
  await order.getByLabel('Quantity', { exact: true }).fill('4');
  await asQuote.click();
  assert.equal(await review.getByLabel('Description').inputValue(), 'Quote only artwork');
  assert.match(await review.locator('.cart-total').innerText(), /₦40,000\.00/);
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await order.getByLabel('Quantity', { exact: true }).inputValue(), '4');
  await asQuote.click();
  assert.equal(await review.getByLabel('Phone').inputValue(), '');
  await review.getByLabel('Customer', { exact: true }).fill('Quote only buyer');
  await review.getByRole('button', { name: 'Save quotation', exact: true }).click();
  await review.waitFor({ state: 'detached' });
  await nav('Jobs');
  assert.doesNotMatch(await page.locator('table').innerText(), /Quote only artwork/);
  await nav('Quotations');
  assert.match(await page.locator('table').innerText(), /Quote only buyer[\s\S]*₦40,000\.00/);
  // The same from a held sale taken up again: Cancel keeps it held, saving the quotation ends it.
  await nav('Counter');
  await page.getByRole('button', { name: 'Add job', exact: true }).click();
  await pick(order.locator('.cart-line').first(), 'Service', { index: 0 });
  await order.getByLabel('Job description').fill('Held artwork');
  await order.getByLabel('Quantity', { exact: true }).fill('5');
  await order.getByRole('button', { name: 'Hold sale', exact: true }).click();
  await order.waitFor({ state: 'detached' });
  const heldSales = () =>
    page.evaluate(() => Object.values({ ...localStorage }).filter((v) => v.includes('Held artwork')).length);
  assert.equal(await heldSales(), 1);
  const resume = async () => {
    await page.getByRole('button', { name: /held/i }).first().click();
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await order.waitFor();
  };
  await resume();
  await asQuote.click();
  assert.equal(await review.getByLabel('Description').inputValue(), 'Held artwork');
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await order.getByLabel('Quantity', { exact: true }).inputValue(), '5');
  assert.equal(await heldSales(), 1, 'Going back keeps the held sale');
  await asQuote.click();
  await review.getByLabel('Customer', { exact: true }).fill('Held sale buyer');
  await review.getByRole('button', { name: 'Save quotation', exact: true }).click();
  await review.waitFor({ state: 'detached' });
  assert.equal(await heldSales(), 0, 'It is a quotation now, not a held sale');
  await nav('Quotations');
  assert.match(await page.locator('table').innerText(), /Held sale buyer[\s\S]*₦50,000\.00/);
  // Duplicate after a price rise: the copied line shows its own old price; a line added here has none,
  // and while a line can't be priced the window never says prices are the same.
  await nav('Services');
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  d = page.getByRole('dialog', { name: 'Edit service', exact: true });
  await d.getByLabel('Price (₦)', { exact: true }).fill('12000');
  await d.getByRole('button', { name: 'Save service', exact: true }).click();
  await d.waitFor({ state: 'detached' });
  await nav('Quotations');
  await page.getByLabel('Quotation status').selectOption('converted');
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  d = page.getByRole('dialog', { name: /^Duplicate quotation/ });
  await d
    .getByText(/1 price changed, marked below\. The total is now ₦36,000\.00 \(it was ₦30,000\.00\)/)
    .waitFor();
  assert.equal(await d.getByText(/was ₦10,000\.00 each/).count(), 1);
  await d.getByRole('button', { name: 'Add another item', exact: true }).click();
  await d.getByText(/could not be worked out yet/).waitFor();
  assert.equal(await d.getByText(/same as before/).count(), 0);
  await pick(d.locator('.cart-line').nth(1), 'Service', { label: 'Design — ₦12,000.00' });
  await d.getByText(/1 price changed/).waitFor();
  await d.getByRole('button', { name: 'Remove', exact: true }).first().click();
  await d.getByText(/Prices are today's, the same as before\. The total is now ₦12,000\.00/).waitFor();
  assert.equal(await d.getByText(/· was/).count(), 0, "The new line is not given the removed line's price");
  assert.deepEqual(errors, []);
  console.log('Quotations check passed');
} finally {
  await browser?.close();
  server.kill();
}
