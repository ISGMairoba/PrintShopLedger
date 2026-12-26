import { readCopy } from './local-copy.mjs';
import { settingsSection } from './settings-navigation.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readTemplateFile } from '../src/template-transfer.mjs';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { fixture } from '../tests/pricing-fixture.mjs';
import { pick, pickedValue, pickOptions } from './pick.mjs';
const port = 4189;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
setTimeout(() => {
  console.error('Pricing template UI check timed out');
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
    await nav('Business Settings');
    await settingsSection(page, 'Pricing templates');
    assert.equal(await page.getByRole('button', { name: 'Start with book', exact: true }).count(), 0);
    assert.equal(
      await page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('button', { name: 'Pricing Templates', exact: true })
        .count(),
      0,
    );
    await page.getByLabel('Enable pricing templates').check();
    await page.getByRole('button', { name: 'Save pricing templates', exact: true }).click();
    // Private costs show on Services, never at checkout.
    await nav('Services');
    assert.match(
      await page.locator('body').innerText(),
      /Binding labour[\s\S]*Private[\s\S]*In templates as\s*binding/,
    );
    await nav('Price & compare');
    assert.equal(await page.getByLabel('Enable pricing templates').count(), 0);
    await page.getByText('No templates to price with', { exact: false }).waitFor();
    await nav('Pricing Templates');
    await page.getByRole('tab', { name: 'Costs', exact: true }).click();
    assert.match(
      await page.getByRole('table', { name: 'Costs used in formulas' }).innerText(),
      /paper_70[\s\S]*₦10 \/ sheet/,
    );
    await page.getByRole('tab', { name: 'Templates', exact: true }).click();
    await page.getByRole('button', { name: 'New template', exact: true }).click();
    const d0 = page.getByRole('dialog', { name: 'New pricing template' });
    await d0.getByLabel('Template name', { exact: true }).fill('Books');
    const add = (name) => d0.getByRole('button', { name, exact: true }).click();
    await add('Add editable variable');
    let section = d0.locator('.template-section').nth(1);
    await section.getByLabel('Label', { exact: true }).fill('Sheets per book');
    if (mobile) {
      const type = section.getByLabel('Variable type', { exact: true });
      await type.selectOption('options');
      const option = section.locator('.template-option-row').first();
      await option.getByLabel('Value', { exact: true }).waitFor();
      const body = d0.locator('.modal-body');
      const positions = () =>
        option.evaluate((row) =>
          Array.from(row.children, (control) => {
            const b = control.getBoundingClientRect();
            return { top: Math.round(b.top - row.getBoundingClientRect().top), height: Math.round(b.height) };
          }),
        );
      const before = await positions();
      assert.ok(before[1].top >= before[0].top + before[0].height + 10);
      assert.ok(before[2].top >= before[1].top + before[1].height + 10);
      assert.equal(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
      await body.evaluate((el) => {
        el.scrollLeft = 20;
      });
      assert.equal(await body.evaluate((el) => el.scrollLeft), 0);
      await option.getByLabel('Label', { exact: true }).focus();
      assert.deepEqual(await positions(), before);
      await type.selectOption('number');
    }
    await section.getByLabel('Default value', { exact: true }).fill('25');
    await section.getByLabel('Minimum', { exact: true }).fill('1');
    await section.getByLabel('Maximum', { exact: true }).fill('500');
    await section.getByLabel('Whole numbers only', { exact: true }).check();
    if (mobile) {
      const body = d0.locator('.modal-body');
      const toolbar = d0.getByRole('tablist', { name: 'Template sections' });
      const top = (await toolbar.boundingBox()).y;
      const spaceAboveFlags = () =>
        section.locator('.template-variable-flags').evaluate((flags) => {
          const maximum = flags.parentElement.querySelector('.form-grid > label:last-child input');
          return flags.getBoundingClientRect().top - maximum.getBoundingClientRect().bottom;
        });
      assert.ok((await spaceAboveFlags()) >= 10, 'Variable flags are separated from Maximum');
      await body.evaluate((el) => {
        el.scrollTop += 100;
      });
      assert.equal((await toolbar.boundingBox()).y, top, 'Section tabs stay outside the scrolling body');
      assert.ok((await spaceAboveFlags()) >= 10, 'Scrolling preserves spacing before focus');
      await section.getByLabel('Maximum', { exact: true }).focus();
      assert.ok((await spaceAboveFlags()) >= 10, 'Focusing Maximum preserves spacing');
    }
    await add('Add editable variable');
    section = d0.locator('.template-section').nth(2);
    await section.getByLabel('Label', { exact: true }).fill('Inner paper');
    await section.getByLabel('Variable type', { exact: true }).selectOption('material');
    await pick(section, 'Add an item', { text: 'Paper 70gsm' });
    await pick(section, 'Add an item', { text: 'Paper 80gsm' });
    // A chosen item has × to remove it; "Can be none" adds a none option, and unticking removes it.
    await section.getByRole('button', { name: /^Remove Paper 80gsm/ }).click();
    await pick(section, 'Add an item', { text: 'Paper 80gsm' });
    await section.getByLabel('Can be none', { exact: true }).check();
    await section.getByLabel('Name for "none"', { exact: true }).fill('No inner paper');
    await section.getByLabel('Can be none', { exact: true }).uncheck();
    // Cards are not sheets: offered, but greyed out with the reason.
    assert.ok(
      (await pickOptions(section, 'Add an item')).some((t) =>
        /^Art card.*uses card, this choice uses sheet/.test(t),
      ),
    );
    await d0.getByRole('tab', { name: /Computed variables/ }).click();
    await add('Add computed variable');
    section = d0.locator('.template-section').first();
    await section.getByLabel('Name', { exact: true }).fill('Paper required');
    await section.getByLabel('Unit', { exact: true }).fill('sheet');
    await section.getByLabel('Take from stock', { exact: true }).selectOption({ label: 'Inner paper' });
    await section
      .getByLabel('Paper required formula', { exact: true })
      .fill('CEILING(quantity * sheets_per_book / 2 * 1.04)');
    await d0.getByRole('tab', { name: /^Expenses/ }).click();
    section = d0.locator('.template-section').first();
    await section.getByLabel('Expense name', { exact: true }).fill('Paper');
    await section.getByLabel('Calculation method', { exact: true }).selectOption('custom');
    await section.getByLabel('Formula · paper', { exact: true }).fill('paper_required * inner_paper_rate');
    await add('Add an expense');
    section = d0.locator('.template-section').nth(1);
    await section.getByLabel('Expense name', { exact: true }).fill('Binding');
    await section.getByLabel('Rate source', { exact: true }).selectOption('binding');
    // "binding" is a cost's formula name, so the expense gets its own name.
    assert.equal(
      await section.getByLabel('Formula · binding_2', { exact: true }).inputValue(),
      'quantity * (binding)',
    );
    assert.equal(await d0.getByRole('button', { name: 'Check & save template', exact: true }).count(), 0);
    await d0.getByRole('button', { name: 'Next: Pricing & preview', exact: true }).click();
    // Defaults: 1 book of 25 sheets = 13 sheets × ₦10 + ₦100 binding = ₦230 → +30% = ₦299 → rounded up to ₦300.
    assert.match(
      await d0.locator('.template-audit').innerText(),
      /Total expense[\s\S]*₦230\.00[\s\S]*Template price\s*₦300\.00/,
    );
    await d0.screenshot({ path: `/tmp/pricing-templates-editor-${mobile ? 'mobile' : 'desktop'}.png` });
    await d0.getByRole('button', { name: 'Check & save template', exact: true }).click();
    await d0.waitFor({ state: 'detached' });
    assert.match(
      await page.locator('.template-grid').innerText(),
      /Books[\s\S]*3 editable variables · 1 computed variables · 2 expenses/,
    );
    await page.screenshot({ path: `/tmp/pricing-templates-page-${mobile ? 'mobile' : 'desktop'}.png` });
    await nav('Quotations');
    await page.getByRole('button', { name: 'New quotation', exact: true }).click();
    let d = page.getByRole('dialog', { name: 'New quotation' });
    await d.getByLabel('Customer', { exact: true }).fill('Book customer');
    await pick(d, 'Service', { label: 'Books — Template' });
    assert.equal((await pickOptions(d, 'Service')).filter((t) => t.includes('Binding labour')).length, 0);
    await d.getByLabel('Quantity', { exact: true }).fill('50');
    // 650 sheets × ₦10 + 50 × ₦100 = ₦11,500 → +30% = ₦14,950 → ₦15,000.
    await d.getByText('₦15,000.00').first().waitFor();
    await d.getByRole('button', { name: 'Save quotation', exact: true }).click();
    await d.waitFor({ state: 'detached' });
    const readState = () => readCopy(page, 'local-trial');
    let state = await readState();
    assert.equal(state.ledger.jobs.length, 0);
    assert.equal(state.ledger.materials[0].available, 2000);
    assert.equal(state.ledger.quotations[0].lines[0].amount, 1500000);
    // Custom (build a price), plans/custom-service.md: a copy of Books with 60% profit, for this
    // quotation only; the saved template stays as it is.
    await page.getByRole('button', { name: 'New quotation', exact: true }).click();
    d = page.getByRole('dialog', { name: 'New quotation' });
    await d.getByLabel('Customer', { exact: true }).fill('Book customer');
    await pick(d, 'Service', { text: 'Custom (build a price)' });
    const start = page.getByRole('dialog', { name: 'Custom price' });
    await start.getByLabel('Start from', { exact: true }).selectOption({ label: 'A copy of Books' });
    await start.getByRole('button', { name: 'Copy and change it', exact: true }).click();
    const builder = page.getByRole('dialog', { name: 'Custom price for this job' });
    for (let i = 0; i < 8; i++) {
      if (await builder.getByRole('button', { name: 'Use for this job', exact: true }).count()) break;
      await builder.getByRole('button', { name: /^Next: / }).click();
    }
    await builder.getByLabel('Default profit rate (%)', { exact: true }).fill('60');
    await builder.screenshot({ path: `/tmp/custom-price-builder-${mobile ? 'mobile' : 'desktop'}.png` });
    await builder.getByRole('button', { name: 'Use for this job', exact: true }).click();
    await builder.waitFor({ state: 'detached' });
    await d.locator('.custom-price-line').getByText('Books (custom)').waitFor();
    await d.getByLabel('Quantity', { exact: true }).fill('50');
    // 650 sheets × ₦10 + 50 × ₦100 = ₦11,500 → +60% = ₦18,400.
    await d.getByText('₦18,400.00').first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await d.screenshot({ path: `/tmp/custom-price-quotation-${mobile ? 'mobile' : 'desktop'}.png` });
    await d.getByRole('button', { name: 'Save quotation', exact: true }).click();
    await d.waitFor({ state: 'detached' });
    state = await readState();
    const custom = state.ledger.quotations.find((x) => x.lines[0].templateSnapshot?.template.custom);
    assert.equal(custom.lines[0].amount, 1840000);
    assert.equal(custom.lines[0].templateSnapshot.template.name, 'Books (custom)');
    assert.equal(
      await page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('printshopledger:branding:v1:local-trial') ?? '{}').settings.pricing
            .templates.length,
      ),
      1,
      'Not added to the saved templates',
    );
    // Price & compare is a sales page, separate from template maintenance.
    await nav('Price & compare');
    const c = page.getByRole('region', { name: 'Price and compare' });
    await c.getByRole('textbox', { name: 'Quantity', exact: true }).fill('50');
    await pick(c, 'Inner paper', { text: 'Paper 80gsm' });
    // 650 × ₦13 + ₦5,000 = ₦13,450 → ₦17,485 → ₦17,500.
    await c.getByText('₦17,500.00').first().waitFor();
    assert.match(
      await c.locator('.template-specs').first().innerText(),
      /Sheets per book[\s\S]*25[\s\S]*Inner paper[\s\S]*Paper 80gsm/,
    );
    await c.getByRole('button', { name: 'Internal job & audit', exact: true }).click();
    assert.match(
      await c.locator('.template-audit').innerText(),
      /Paper required[\s\S]*650 sheet[\s\S]*Stock taken at checkout[\s\S]*Paper 80gsm[\s\S]*650 sheet/i,
    );
    await c.getByLabel('Quantities', { exact: true }).fill('50, 100');
    await c.getByLabel('Add an option set', { exact: true }).selectOption({ label: 'Sheets per book' });
    await c.getByRole('button', { name: 'Compare prices', exact: true }).click();
    assert.match(
      await c.getByRole('table', { name: 'Compared options' }).innerText(),
      /50[\s\S]*₦17,500\.00[\s\S]*100[\s\S]*₦35,000\.00/,
    );
    await c.getByText('Choose what to share', { exact: true }).click();
    const common = c.locator('.compare-share-options').getByRole('combobox');
    await common.selectOption('above');
    const sharedColumns = c.getByRole('group', { name: 'Columns to share' });
    await sharedColumns
      .locator('label.compare-column-common')
      .filter({ hasText: 'Sheets per book' })
      .waitFor();
    assert.equal(
      await sharedColumns.locator('label.compare-column-common').filter({ hasText: 'Quantity' }).count(),
      0,
    );
    const compared = c.getByRole('table', { name: 'Compared options' });
    await compared.locator('th.compare-column-common').filter({ hasText: 'Sheets per book' }).waitFor();
    assert.equal(await compared.locator('td.compare-column-common').count(), 2);
    const commonColumn = sharedColumns.getByLabel('Sheets per book', { exact: true });
    await commonColumn.uncheck();
    await commonColumn.check();
    await c.getByText('See the text', { exact: true }).click();
    const shareText = c.getByLabel('Comparison text for chat', { exact: true });
    assert.match(
      await shareText.inputValue(),
      /Common to all options[\s\S]*Sheets per book: 25[\s\S]*Option 1/,
    );
    assert.equal((await shareText.inputValue()).match(/Sheets per book/g)?.length, 1);
    await common.selectOption('omit');
    assert.equal(await sharedColumns.locator('label.compare-column-common').count(), 0);
    await c
      .getByRole('group', { name: 'Columns to share' })
      .getByLabel('Unit price', { exact: true })
      .uncheck();
    assert.doesNotMatch(await shareText.inputValue(), /Sheets per book|Inner paper| each/);
    assert.match(await shareText.inputValue(), /Quantity: 50 items[\s\S]*₦35,000/);
    await common.selectOption('above');
    await c.getByText('See the text', { exact: true }).click();
    await c.getByText('Choose what to share', { exact: true }).click();
    // The comparison downloads as a PDF or a picture (A4, A5 or 80 mm), as receipts do.
    await c.getByLabel('Customer name for the comparison', { exact: true }).fill('Book customer');
    for (const [button, name] of [
      ['PDF (A4)', 'Books-options.pdf'],
      ['PDF (A5)', 'Books-options-A5.pdf'],
      ['PDF (80mm)', 'Books-options-80mm.pdf'],
      ['Picture (A4)', 'Books-options.png'],
      ['Picture (80mm)', 'Books-options-80mm.png'],
    ]) {
      await c.getByRole('button', { name: 'Download', exact: true }).click();
      const download = page.waitForEvent('download');
      await c
        .getByRole('group', { name: 'Download' })
        .getByRole('button', { name: button, exact: true })
        .click();
      const file = await download;
      assert.equal(file.suggestedFilename(), name);
      assert.ok((await file.path()) && (await import('node:fs')).statSync(await file.path()).size > 2000);
    }
    // The other buttons still work afterwards.
    await c.getByRole('button', { name: 'Use option', exact: true }).last().click();
    assert.equal(await c.getByRole('textbox', { name: 'Quantity', exact: true }).inputValue(), '100');
    await c.getByRole('textbox', { name: 'Quantity', exact: true }).fill('50');
    await c.getByText('₦17,500.00').first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({
      path: `/tmp/pricing-templates-${mobile ? 'mobile' : 'desktop'}.png`,
      fullPage: true,
    });
    // Start checkout carries the priced line; checkout shows only the variables and the price.
    await c.getByRole('button', { name: 'Start checkout', exact: true }).click();
    d = page.getByRole('dialog', { name: 'Add job' });
    assert.equal(await d.getByLabel('Quantity', { exact: true }).inputValue(), '50');
    await d.getByText('₦17,500.00').first().waitFor();
    assert.equal(await d.getByRole('button', { name: 'Internal job & audit', exact: true }).count(), 0);
    assert.equal(await d.getByLabel('Compare options', { exact: true }).count(), 0);
    await d.getByLabel('Customer name or phone', { exact: true }).fill('Book');
    await d.getByRole('option', { name: /Book customer/ }).click();
    await d.getByLabel('Money received (₦)', { exact: true }).fill('5000');
    await d.getByRole('button', { name: 'Complete checkout', exact: true }).click();
    await d.waitFor({ state: 'detached' });
    const receipt = page.getByRole('dialog');
    assert.match(await receipt.innerText(), /Books/);
    await receipt.getByRole('button', { name: 'Close', exact: true }).click();
    state = await readState();
    assert.equal(state.ledger.jobs.length, 1);
    assert.equal(state.ledger.jobs[0].amount, 1750000);
    assert.deepEqual(
      state.ledger.materials.map((m) => m.available),
      [2000, 1350, 100],
    );
    assert.equal(state.ledger.materialHistory.length, 1);
    // Enter from sheet (plans/job-sheets.md, step 3): the times written on a printed list.
    await nav('Jobs');
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('button', { name: 'Enter from sheet', exact: true }).click();
    const entry = page.getByRole('dialog', { name: 'Enter from sheet' });
    await entry.getByLabel('List number', { exact: true }).fill('JS-CHECK');
    await entry
      .getByLabel('Job number', { exact: true })
      .fill(`#${state.ledger.jobs[0].id.slice(0, 8).toUpperCase()}`);
    // The job was just sold: it started and finished this minute (paper times are to the minute).
    const [started, finished] = await page.evaluate(() =>
      [0, 0].map((h) => {
        const t = new Date(Date.now() - h * 3600000);
        t.setMinutes(t.getMinutes() - t.getTimezoneOffset());
        return t.toISOString().slice(0, 16);
      }),
    );
    // The job's own stages. Finishing its stage needs the materials confirmed first: the window
    // says so; started alone moves it into the stage.
    const [, first] = state.ledger.jobs[0].workflow;
    await entry.getByLabel(`${first} started`, { exact: true }).fill(started);
    await entry.getByLabel(`${first} finished`, { exact: true }).fill(finished);
    await entry.getByRole('button', { name: 'Save this job', exact: true }).click();
    await entry.getByText(/Confirm the materials used on #.+ first/).waitFor();
    await entry.getByLabel(`${first} finished`, { exact: true }).fill('');
    await entry.screenshot({ path: `/tmp/sheet-entry-${mobile ? 'mobile' : 'desktop'}.png` });
    await entry.getByRole('button', { name: 'Save this job', exact: true }).click();
    await entry.getByText(`is now at ${first}. Type the next job number.`, { exact: false }).waitFor();
    await entry.getByRole('button', { name: 'Close', exact: true }).last().click();
    state = await readState();
    assert.equal(state.ledger.jobs[0].productionStatus, first);
    assert.ok(
      Math.abs(Date.now() - Date.parse(state.ledger.jobs[0].stageAt)) < 3 * 60000,
      'At the time written',
    );
    // Start quotation opens a new quotation with the template line.
    await nav('Price & compare');
    await page
      .getByRole('region', { name: 'Price and compare' })
      .getByLabel('Quantity', { exact: true })
      .fill('20');
    await page.getByRole('button', { name: 'Start quotation', exact: true }).click();
    d = page.getByRole('dialog', { name: 'New quotation' });
    assert.equal(await d.getByLabel('Quantity', { exact: true }).inputValue(), '20');
    await d.getByRole('button', { name: 'Close', exact: true }).first().click();
    await d.waitFor({ state: 'detached' });
    // Saved costs can be imported once, then reused without overwriting current amounts.
    await nav('Pricing Templates');
    await page.getByRole('tab', { name: 'Costs', exact: true }).click();
    const importCosts = async (amount) => {
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'Import costs', exact: true }).click();
      await (await chooser).setFiles({
        name: 'costs.json',
        mimeType: 'application/json',
        buffer: Buffer.from(
          JSON.stringify({
            format: 'printshopledger.pricing-costs',
            version: 1,
            costs: [
              {
                description: 'Imported training cost',
                costing: { key: 'training_imported', amount, per: 1, unit: 'item' },
              },
              {
                description: 'Customer supplied',
                costing: { key: 'training_supplied', amount: 0, per: 1, unit: 'item' },
              },
            ],
          }),
        ),
      });
    };
    const beforeCosts = await readState();
    await importCosts(5000);
    let costDialog = page.getByRole('dialog', { name: 'Import saved costs', exact: true });
    await costDialog.getByText(/Create 2 private costs and keep 0/).waitFor();
    await costDialog.getByRole('button', { name: 'Save imported costs', exact: true }).click();
    await costDialog.waitFor({ state: 'detached' });
    let withCosts = await readState();
    assert.equal(
      withCosts.ledger.services.find((s) => s.costing?.key === 'training_imported').costing.amount,
      5000,
    );
    assert.equal(withCosts.ledger.services.find((s) => s.costing?.key === 'training_supplied').private, true);
    assert.deepEqual(withCosts.ledger.materials, beforeCosts.ledger.materials);
    assert.deepEqual(withCosts.ledger.payments, beforeCosts.ledger.payments);
    await importCosts(9000);
    costDialog = page.getByRole('dialog', { name: 'Import saved costs', exact: true });
    await costDialog.getByText(/Create 0 private costs and keep 2/).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await costDialog.screenshot({
      path: `/tmp/pricing-templates-costs-${mobile ? 'mobile' : 'desktop'}.png`,
    });
    await costDialog.getByRole('button', { name: 'Save imported costs', exact: true }).click();
    await costDialog.waitFor({ state: 'detached' });
    withCosts = await readState();
    assert.equal(
      withCosts.ledger.services.find((s) => s.costing?.key === 'training_imported').costing.amount,
      5000,
    );
    assert.equal(withCosts.ledger.services.length, beforeCosts.ledger.services.length + 2);
    // File transfer is reviewed first, keeps existing jobs/stock intact, and survives reload.
    await nav('Pricing Templates');
    await page.getByRole('tab', { name: 'Templates', exact: true }).click();
    let card = page
      .locator('.template-card')
      .filter({ has: page.getByRole('heading', { name: 'Books', exact: true }) });
    await card.getByRole('button', { name: 'Export', exact: true }).click();
    let transfer = page.getByRole('dialog', { name: 'Export pricing templates', exact: true });
    assert.match(await transfer.innerText(), /fixed amounts|fixed/i);
    const downloadEvent = page.waitForEvent('download');
    await transfer.getByRole('button', { name: 'Download file', exact: true }).click();
    const exported = await downloadEvent;
    const exportedText = await readFile(await exported.path(), 'utf8');
    const portable = readTemplateFile(exportedText);
    assert.equal(portable.templates.length, 1);
    await transfer.getByRole('button', { name: 'Close', exact: true }).click();
    // Unsupported file sharing downloads a portable file and explains attachment.
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false }),
    );
    await card.getByRole('button', { name: 'Share', exact: true }).click();
    transfer = page.getByRole('dialog', { name: 'Share pricing template', exact: true });
    const sharedDownload = page.waitForEvent('download');
    await transfer.getByRole('button', { name: 'Share file', exact: true }).click();
    await sharedDownload;
    await transfer.getByText(/File downloaded. Attach it/).waitFor();
    await transfer.getByRole('button', { name: 'Close', exact: true }).click();
    const importFile = async (text) => {
      const chooserEvent = page.waitForEvent('filechooser');
      // On narrow screens ToolbarActions may put Import in the More menu.
      const importButton = page.getByRole('button', { name: 'Import', exact: true });
      if (!(await importButton.isVisible())) await page.getByRole('button', { name: /More/ }).click();
      await importButton.click();
      await (await chooserEvent).setFiles({
        name: 'templates.json',
        mimeType: 'application/json',
        buffer: Buffer.from(text),
      });
    };
    await importFile('{');
    await page.getByText('This is not a valid template JSON file.', { exact: true }).waitFor();
    await importFile(exportedText);
    transfer = page.getByRole('dialog', { name: 'Import pricing templates', exact: true });
    assert.equal(
      await transfer.getByLabel('Template name', { exact: true }).inputValue(),
      'Books (import 1)',
    );
    const match = transfer.locator('select').first();
    const suggested = await match.inputValue();
    assert.ok(suggested);
    await match.selectOption('');
    assert.equal(
      await transfer.getByRole('button', { name: 'Import 1 template', exact: true }).isDisabled(),
      true,
    );
    await match.selectOption(suggested);
    await transfer.getByText(/All references matched/).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await transfer.screenshot({ path: `/tmp/pricing-templates-import-${mobile ? 'mobile' : 'desktop'}.png` });
    const beforeImport = await readState();
    await transfer.getByRole('button', { name: 'Import 1 template', exact: true }).click();
    await transfer.waitFor({ state: 'detached' });
    const afterImport = await readState();
    assert.deepEqual(afterImport.ledger, beforeImport.ledger);
    assert.deepEqual(afterImport.pending, beforeImport.pending);
    await page.reload();
    await page.getByRole('button', { name: 'Explore demo', exact: true }).click();
    await nav('Pricing Templates');
    await page.getByRole('tab', { name: 'Templates', exact: true }).click();
    await page.getByRole('heading', { name: 'Books (import 1)', exact: true }).waitFor();
    await nav('Business Settings');
    await settingsSection(page, 'Pricing templates');
    await page.getByLabel('Enable pricing templates').uncheck();
    await page.getByRole('button', { name: 'Save pricing templates', exact: true }).click();
    assert.equal(
      await page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('button', { name: 'Pricing Templates', exact: true })
        .count(),
      0,
    );
    assert.equal(
      await page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('button', { name: 'Price & compare', exact: true })
        .count(),
      0,
    );
    await nav('Counter');
    await page.getByRole('button', { name: 'Add job', exact: true }).click();
    d = page.getByRole('dialog', { name: 'Add job' });
    assert.equal((await pickOptions(d, 'Service')).filter((t) => t.includes('Books — Template')).length, 0);
    await d.getByRole('button', { name: 'Close', exact: true }).click();
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Pricing templates passed: ${mobile ? 'phone, dark theme' : 'desktop, light theme'}`);
  }
} catch (error) {
  if (browser)
    for (const context of browser.contexts())
      for (const page of context.pages()) {
        console.error('Current dialogs:', await page.getByRole('dialog').allTextContents());
        await page.screenshot({ path: '/tmp/pricing-templates-failure.png', fullPage: true }).catch(() => {});
      }
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
