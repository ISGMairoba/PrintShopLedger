import { readCopy } from './local-copy.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { fixture } from '../tests/pricing-fixture.mjs';
const port = 4231;
const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { stdio: 'inherit' },
);
let browser;
setTimeout(() => {
  console.error('Item filters check timed out');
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
    // Two tags to choose by, and enough others to need scrolling.
    ledger.services[0].tags = ['alpha', 'beta'];
    ledger.services[1].tags = ['alpha', ...Array.from({ length: 24 }, (_, i) => `another tag ${i + 1}`)];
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
    // Point of Service is for selling: no catalogue editing there.
    await nav('Counter');
    assert.equal(await page.getByRole('button', { name: 'Edit product', exact: true }).count(), 0);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    for (const where of ['Services', 'Products']) {
      await nav(where);
      const button = page.getByRole('button', { name: /^Tags/ });
      const row = page.getByRole('group', { name: 'Filter by tag' });
      await button.waitFor();
      if (where === 'Services') {
        const filters = page.getByRole('button', { name: 'Filters', exact: true });
        const add = page.getByRole('button', { name: 'Add service', exact: true });
        const search = page.getByLabel('Search services', { exact: true });
        const first = await search.boundingBox();
        assert.ok(Math.abs(first.y - (await button.boundingBox()).y) < 4);
        if (!mobile) assert.ok(Math.abs(first.y - (await add.boundingBox()).y) < 4);
        await filters.click();
        await page.getByLabel('Service status').waitFor();
        await filters.click();
        assert.ok(await overflow());
      }
      assert.equal(await row.count(), 0, 'The tags start hidden');
      assert.equal(await page.getByText('Clear filters').count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Reset filters' }).count(), 0);
      await button.click();
      await row.waitFor();
      // One row that scrolls by itself; the page never does.
      const box = await row.evaluate((el) => ({
        scrolls: el.scrollWidth > el.clientWidth,
        tops: new Set([...el.children].map((x) => x.offsetTop)).size,
      }));
      assert.deepEqual(box, { scrolls: true, tops: 1 });
      assert.equal(await overflow(), true, `${where}: the page itself does not scroll sideways`);
      const toolbar = await page.locator('.toolbar').filter({ has: button }).boundingBox();
      assert.ok(
        (await row.boundingBox()).y >= toolbar.y + toolbar.height - 1,
        'The row is under the filters',
      );
      const chip = (name) => row.getByRole('button', { name, exact: true });
      const all = await page.locator('tbody tr').count();
      await chip('alpha').click();
      assert.equal(await chip('alpha').getAttribute('aria-pressed'), 'true');
      const alpha = await page.locator('tbody tr').count();
      assert.ok(alpha < all, `${alpha} of ${all}`);
      await chip('beta').click();
      assert.equal(await page.locator('tbody tr').count(), 1, 'Every chosen tag must be on the item');
      await page.screenshot({ path: `/tmp/tags-${where}-${mobile ? 'mobile' : 'desktop'}.png` });
      // Hiding the row keeps the choice, and the button counts it; so does reloading.
      await button.click();
      assert.equal(await row.count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Tags, 2 selected', exact: true }).count(), 1);
      assert.equal(await page.locator('tbody tr').count(), 1);
      await nav(where === 'Services' ? 'Products' : 'Services');
      if (where === 'Services')
        assert.equal(await page.getByRole('button', { name: 'Tags', exact: true }).count(), 1);
      await nav(where);
      await page.getByRole('button', { name: 'Tags, 2 selected', exact: true }).click();
      await chip('beta').click();
      assert.equal(await page.locator('tbody tr').count(), alpha);
      await page.getByRole('button', { name: 'Reset filters', exact: true }).click();
      assert.equal(await page.locator('tbody tr').count(), all);
    }
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Item filters passed: ${mobile ? 'phone, dark theme' : 'desktop, light theme'}`);
  }
} catch (error) {
  if (browser)
    for (const context of browser.contexts())
      for (const page of context.pages()) {
        console.error('Current dialogs:', await page.getByRole('dialog').allTextContents());
        await page.screenshot({ path: '/tmp/item-filters-failure.png', fullPage: true }).catch(() => {});
      }
  throw error;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
