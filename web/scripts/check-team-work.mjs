import { settingsSection } from './settings-navigation.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { useUsualSteps } from './usual-steps.mjs';
import { chromium, webkit } from 'playwright';
import { pick } from './pick.mjs';

// Team work (plans/job-assignment.md): switching it on, adding a Team person, assigning a job,
// "Done by" with Done at when the job moves on, and confirming the work, on desktop and iPhone.

const port = 4251;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
setTimeout(() => {
  console.error('Team work check timed out');
  process.exit(1);
}, 300000).unref();
const fits = async (page, what) =>
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    true,
    `${what} fits the screen`,
  );
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}`)).ok) break;
    } catch {}
    await delay(100);
  }
  for (const mobile of [false, true]) {
    browser = await (mobile ? webkit : chromium).launch({ headless: true });
    const context = await browser.newContext(
      mobile
        ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
        : { viewport: { width: 1280, height: 900 } },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${port}`);
    await page.getByRole('button', { name: 'Explore demo' }).click();
    const nav = async (name) => {
      if (mobile) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
      }
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
    };
    const closeDialogs = async () => {
      while (await page.getByRole('dialog').count())
        await page
          .getByRole('dialog')
          .last()
          .getByRole('button', { name: 'Close', exact: true })
          .first()
          .click();
    };
    await nav('My Account');
    const avatar = await page.locator('.initials-form .user-avatar').boundingBox();
    const initials = await page.getByLabel('Initials', { exact: true }).boundingBox();
    assert.ok(
      Math.abs(avatar.y + avatar.height / 2 - initials.y - initials.height / 2) <= 1,
      'Initials preview aligns with input',
    );

    await page.getByRole('button', { name: 'Move Dashboard down' }).click();
    await page.getByRole('button', { name: 'Remove Dashboard' }).click();
    const picker = page.getByRole('combobox', { name: 'Add shortcut' });
    await picker.fill('Customers');
    await picker.blur();
    await page.getByRole('button', { name: 'Move Customers up' }).click();
    await fits(page, 'Mobile navigation');
    if (mobile) {
      const shortcuts = page.getByRole('navigation', { name: 'Shortcuts' });
      await shortcuts.getByRole('button', { name: 'Customers' }).waitFor();
      assert.equal(
        await shortcuts
          .getByRole('button')
          .nth(1)
          .innerText()
          .then((s) => s.trim()),
        'Customers',
      );
    }
    await page.getByRole('button', { name: 'Restore default shortcuts' }).click();
    await useUsualSteps(page, nav);

    // Off by default: no Team tab. The General Manager switches it on.
    await nav('Users');
    assert.equal(
      await page.getByRole('tab', { name: 'Team', exact: true }).count(),
      0,
      'No Team tab while off',
    );
    await nav('Business Settings');
    await settingsSection(page, 'Jobs & payments');
    await page.getByLabel('Job description entry').selectOption('optional');
    await page.getByRole('button', { name: 'Save job and payment settings', exact: true }).click();
    await page.getByText('Job and payment settings saved.', { exact: true }).waitFor();
    // Switched on in Features; its own Team work tab appears once saved.
    await settingsSection(page, 'Features');
    const track = page.getByLabel('Track team work', { exact: true });
    assert.equal(await track.isChecked(), false, 'Team work is off by default');
    await track.check();
    await page.getByRole('button', { name: 'Save features', exact: true }).click();
    await page.getByText('Features saved.', { exact: true }).waitFor();
    await settingsSection(page, 'Team work');
    assert.equal(await page.getByLabel('Ask "Done by" on every stage move').isChecked(), true);
    assert.equal(await page.getByLabel('Who confirms work').inputValue(), '2');

    await page.getByLabel('Commission', { exact: true }).check();
    await page.getByRole('button', { name: /Save team work settings/i }).click();
    await page.getByText('Team work settings saved.', { exact: true }).waitFor();
    // A Team person added by name.
    await nav('Users');
    await page.getByRole('tab', { name: 'Team', exact: true }).click();
    await page.getByRole('button', { name: 'Add person', exact: true }).click();
    let d = page.getByRole('dialog', { name: 'Add a Team person' });
    await d.getByLabel('Name').fill('Ada Finisher');
    await d.getByLabel('Role (optional)').fill('Finisher');
    await fits(page, 'Add a Team person');
    await page.screenshot({ path: `/tmp/team-person-${mobile ? 'mobile' : 'desktop'}.png` });
    await d.getByRole('button', { name: 'Save person', exact: true }).click();
    await d.waitFor({ state: 'detached' });
    await page.getByText('Ada Finisher', { exact: true }).first().waitFor();

    // A job to work on.
    await nav('Services');
    await page.getByRole('button', { name: 'Add service', exact: true }).click();
    d = page.getByRole('dialog', { name: 'Add service' });
    await d.getByLabel('Service description').fill('Laminating');
    await d.getByLabel('Price (₦)').fill('1000');
    await d.getByRole('button', { name: 'Save service', exact: true }).click();
    await d.waitFor({ state: 'detached' });
    await nav('Users');
    await page.getByRole('tab', { name: 'Team', exact: true }).click();
    await page.getByText('Stage commissions', { exact: true }).click();
    const servicePicker = page.getByRole('combobox', { name: 'Service or template' });
    await servicePicker.fill('Laminating');
    await servicePicker.blur();
    await page.getByLabel('Printing commission', { exact: true }).fill('500');
    await page.getByLabel('Printing basis', { exact: true }).selectOption('unit');
    await fits(page, 'Stage commissions');
    await page.getByRole('button', { name: 'Save stage commissions' }).click();
    await page.getByText('Stage commissions saved.', { exact: true }).waitFor();
    await nav('Counter');
    await page.getByRole('button', { name: 'Add job', exact: true }).click();
    d = page.getByRole('dialog', { name: 'Add job' });
    await d.getByRole('button', { name: 'Add new customer', exact: true }).click();
    const cd = page.getByRole('dialog', { name: 'Add customer' });
    await cd.getByLabel('Full name').fill('Team customer');
    await cd.getByLabel('Phone number').fill('08012345679');
    await cd.getByRole('button', { name: 'Save customer', exact: true }).click();
    await cd.waitFor({ state: 'detached' });
    await pick(d.locator('.cart-line').first(), 'Service', { label: 'Laminating — ₦1,000.00' });
    await d.getByLabel('Money received (₦)').fill('0');
    await d.getByRole('button', { name: 'Complete checkout', exact: true }).click();
    await d.waitFor({ state: 'detached', timeout: 8000 }).catch(async () => {
      throw Error(`Checkout did not finish: ${(await d.innerText()).slice(0, 600)}`);
    });
    await closeDialogs();

    // Assign the whole job to Ada (from the job's details).
    await nav('Jobs');
    await page.getByRole('button', { name: 'Laminating', exact: true }).first().click();
    const details = page.getByRole('dialog').last();
    await details.getByRole('button', { name: 'Assign', exact: true }).click();
    d = page.getByRole('dialog', { name: 'Assign job' });
    await d.getByLabel('Assign Ada Finisher').check();
    await fits(page, 'Assign job');
    await d.getByRole('button', { name: 'Save assignment', exact: true }).click();
    await d.waitFor({ state: 'detached' });
    await details.getByText('Ada Finisher').first().waitFor();
    await closeDialogs();

    // Print job list (plans/job-sheets.md): each person on their own page, as a PDF on A4 and the
    // 80 mm roll, and as a picture.
    // Under More on the Jobs page, with Enter from sheet.
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    await page.getByRole('button', { name: 'Print the job list', exact: true }).click();
    d = page.getByRole('dialog', { name: 'Print the job list' });
    await d.getByLabel('For', { exact: true }).selectOption('each');
    await d.getByText(/for \d+ lists?\./).waitFor();
    await fits(page, 'Print the job list');
    await page.screenshot({ path: `/tmp/team-job-list-${mobile ? 'mobile' : 'desktop'}.png` });
    for (const [label, name] of [
      ['PDF (A4)', /^Job-list\.pdf$/],
      ['PDF (80mm)', /^Job-list-80mm\.pdf$/],
      ['Picture (A4)', /^Job-list-JS-.+\.png$/],
    ]) {
      const waiting = page.waitForEvent('download');
      await d.getByRole('button', { name: 'Download', exact: true }).click();
      await d.getByRole('button', { name: label, exact: true }).click();
      const download = await waiting;
      assert.match(download.suggestedFilename(), name);
      const bytes = await readFile(await download.path());
      assert.equal(bytes.subarray(0, 4).toString('latin1'), label.startsWith('PDF') ? '%PDF' : '\x89PNG');
    }
    await closeDialogs();
    await page.getByRole('button', { name: 'Laminating', exact: true }).first().click();

    // Outsourcing (owner, 28 Nov): Printing given to an outside vendor, with its expected cost.
    await details
      .getByRole('button', { name: /^(Assign|Change)$/ })
      .first()
      .click();
    d = page.getByRole('dialog', { name: 'Assign job' });
    const printing = await d
      .getByLabel('Assign', { exact: true })
      .locator('option', { hasText: /^Only Printing/ })
      .getAttribute('value');
    await d.getByLabel('Assign', { exact: true }).selectOption(printing);
    await d.getByLabel('Assign Ada Finisher').uncheck();
    await d.getByLabel('Outsource to a vendor').check();
    await d.getByLabel('Vendor', { exact: true }).fill('Lagos Press');
    await d.getByLabel('Expected cost').fill('4500');
    await fits(page, 'Assign to a vendor');
    await d.getByRole('button', { name: 'Save assignment', exact: true }).click();
    await d.waitFor({ state: 'detached' });
    await details
      .getByText(/Printing: outsourced to Lagos Press · about ₦4,500\.00/)
      .first()
      .waitFor();

    // Marking it complete asks who did the work, pre-filled with Ada; over several stages, each stage
    // can have its own Done by, Printing starting from the vendor.
    await details.getByRole('button', { name: 'Mark as Complete', exact: true }).click();
    d = page.getByRole('dialog', { name: /^Move job to/ });
    await d.getByLabel('Each stage separately (different people or vendors)').check();
    const printingDone = d.locator('fieldset.done-by', { hasText: 'Done by (Printing)' });
    assert.equal(await printingDone.getByLabel('Vendor', { exact: true }).inputValue(), 'Lagos Press');
    assert.equal(await printingDone.getByLabel("Vendor's cost").inputValue(), '4500');
    await fits(page, 'Done by each stage');
    await d.getByLabel('Same Done by for all of them').check();
    assert.equal(await d.getByLabel('Done by Ada Finisher').isChecked(), true, 'Assignee pre-filled');
    await d.getByLabel('Done by Local trial user').check();
    await d.getByLabel('Shares').selectOption('percent');
    await d.getByLabel('Share for Ada Finisher').fill('70');
    await d.getByLabel('Share for Local trial user').fill('20');
    await fits(page, 'Done by');
    const rows = await d.locator('.done-by .page-limit-list > label:visible').evaluateAll((labels) =>
      labels.map((label) => {
        const { x, y, height } = label.getBoundingClientRect();
        return { x, y, height };
      }),
    );
    assert.ok(rows.length >= 2);
    for (const row of rows) {
      assert.ok(row.height >= 24, 'The whole row stays tappable');
      assert.ok(row.height <= 34, 'Short checkbox rows stay compact');
    }
    if (mobile) assert.ok(rows[1].y - rows[0].y <= 34, 'No extra mobile gap between choices');

    await page.screenshot({ path: `/tmp/team-done-by-${mobile ? 'mobile' : 'desktop'}.png` });
    await d.getByRole('button', { name: 'Mark as Complete', exact: true }).click();
    await d.getByText('The shares must add up to 100%.', { exact: true }).waitFor();
    await d.getByLabel('Share for Local trial user').fill('30');
    await d.getByRole('button', { name: 'Mark as Complete', exact: true }).click();
    await d.waitFor({ state: 'detached' });
    await closeDialogs();

    // The work waits to be confirmed; it is credited to the trial user too, but no one else confirms.
    await nav('Users');
    await page.getByRole('tab', { name: /^Work to confirm/ }).click();
    await page.getByText('Ada Finisher 70%, Local trial user 30%').first().waitFor();
    await page.getByRole('button', { name: /^Select all you can confirm/ }).click();
    await page.getByRole('button', { name: /^Confirm selected/ }).click();
    await page.getByText('No work is waiting to be confirmed.', { exact: true }).waitFor();
    await fits(page, 'Work to confirm');

    // A correction (the trial user is cleared: saved at once, with the reason).
    await nav('Jobs');
    await page.getByRole('button', { name: 'Laminating', exact: true }).first().click();
    const job = page.getByRole('dialog').last();
    await job.getByText(/^Work records/).click();
    await job.getByRole('button', { name: 'Correct', exact: true }).first().click();
    d = page.getByRole('dialog', { name: /^Correct work/ });
    await d.getByLabel('Share for Ada Finisher').fill('80');
    await d.getByLabel('Share for Local trial user').fill('20');
    await d.getByLabel('Reason for the correction').fill('Ada did most of it');
    await fits(page, 'Correct work');
    await d.getByRole('button', { name: 'Save correction', exact: true }).click();
    await d.waitFor({ state: 'detached' });
    await job.getByText('Ada Finisher 80%, Local trial user 20%').first().waitFor();
    await job
      .getByText(/Corrected 1×/)
      .first()
      .waitFor();
    await closeDialogs();

    // Hide amounts (owner, 28 Nov): no amount left on screen (this sale took no money: no payments),
    // and back with one tap.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole('button', { name: 'Hide amounts', exact: true }).click();
    for (const name of ['Dashboard', 'Jobs', 'Customers', 'Reports']) {
      await nav(name);
      await page.getByRole('heading', { level: 1, name }).waitFor();
      if (name !== 'Reports') await page.locator('main').getByText('₦ ••••').first().waitFor();
      else await delay(1000);
      assert.doesNotMatch(await page.locator('main').innerText(), /₦\s?\d/, `${name}: amounts hidden`);
    }
    await fits(page, 'Hidden amounts');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
    await nav('Dashboard');
    await page.locator('main').getByText(/₦\d/).first().waitFor();
    assert.deepEqual(errors, []);
    await browser.close();
    browser = undefined;
    console.log(`Team work passed ${mobile ? 'iPhone WebKit' : 'desktop Chromium'}`);
  }
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
