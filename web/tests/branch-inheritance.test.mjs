import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBranding, defaultBranding } from '../src/business-branding.mjs';
import { pricingOverride, settingsForBranch, setBranchSettings, validateBranches } from '../src/branches.mjs';
import { fixture } from './pricing-fixture.mjs';

const branches = [
  { id: 'main', name: 'Main' },
  { id: 'b-wrapup', name: 'WrapUp' },
  { id: 'b-outlet', name: 'Outlet', inheritFrom: 'b-wrapup' },
  { id: 'b-second', name: 'Second', inheritFrom: 'b-outlet' },
];

test('Main, brand, child and grandchild have distinct identities and inherit unsaved fields', () => {
  const settings = validateBranding({
    ...defaultBranding(),
    businessName: 'Organisation',
    branches,
    branchSettings: {
      main: { profile: { businessName: 'Mairoba' } },
      'b-wrapup': { profile: { businessName: 'WrapUp', address: 'Studio' } },
      'b-outlet': { profile: { address: 'Outlet' } },
    },
  });
  assert.equal(settings.businessName, 'Organisation');
  assert.equal(settingsForBranch(settings, 'main').businessName, 'Mairoba');
  const second = settingsForBranch(settings, 'b-second');
  assert.equal(second.businessName, 'WrapUp');
  assert.equal(second.address, 'Outlet');
  settings.branchSettings = setBranchSettings(settings, 'b-outlet', 'profile', null);
  assert.equal(settingsForBranch(settings, 'b-second').address, 'Studio');
});

test('pricing controls leave the shared template catalogue live after validation and save', () => {
  const { settings } = fixture();
  const before = { ...settings.pricing, templates: [] };
  const pricing = pricingOverride(undefined, before, { ...before, enabled: false });
  assert.deepEqual(pricing, { enabled: false });
  const current = validateBranding({
    ...settings,
    pricing: before,
    branches,
    branchSettings: { 'b-wrapup': { pricing: { pricing } } },
  });
  assert.deepEqual(current.branchSettings['b-wrapup'].pricing.pricing, pricing);
  const next = validateBranding({ ...current, pricing: settings.pricing });
  const inherited = settingsForBranch(next, 'b-second').pricing;
  assert.equal(inherited.enabled, false);
  assert.deepEqual(inherited.templates, next.pricing.templates);
  assert.ok(inherited.templates.length > 0);
});

test('cycles, missing sources, store parents and closed sources cannot be saved', () => {
  for (const patch of [
    { inheritFrom: 'b-second' },
    { kind: 'store' },
    { archived: true },
    { inheritFrom: 'b-missing' },
  ])
    assert.throws(
      () => validateBranches(branches.map((b, i) => (i === 1 ? { ...b, ...patch } : b))),
      /loop|open branch/,
    );
});

test('changing business type preserves partner eligibility and price list policies', () => {
  const features = { Partners: true, 'Partner stock required': true, 'Price lists': true };
  assert.deepEqual(
    settingsForBranch({ branches: [{ id: 'main', type: 'retail' }], features }, 'main').features,
    features,
  );
});

test('a template copy belongs to its branch and linked branches follow it until detached', async () => {
  const { localTemplates, saveTemplateList, templateOwner } = await import('../src/branches.mjs');
  const { settings } = fixture();
  const base = validateBranding({
    ...settings,
    branches,
    branchSettings: { 'b-wrapup': { pricing: { pricing: { customRank: 3 } } } },
  });
  const source = base.pricing.templates;
  assert.ok(source.length);
  assert.equal(templateOwner(base, 'b-outlet'), undefined);
  const copy = validateBranding(localTemplates(base, 'b-wrapup', source));
  assert.equal(templateOwner(copy, 'b-second'), 'b-wrapup');
  assert.throws(() => saveTemplateList(copy, 'b-outlet', []), /source branch/);
  const local = validateBranding(saveTemplateList(copy, 'b-wrapup', []));
  assert.equal(settingsForBranch(local, 'b-wrapup').pricing.customRank, 3);
  assert.deepEqual(settingsForBranch(local, 'b-second').pricing.templates, []);
  assert.deepEqual(settingsForBranch(local, 'main').pricing.templates, source);
  const detached = validateBranding(localTemplates(local, 'b-outlet', []));
  const refreshed = validateBranding(saveTemplateList(detached, 'b-wrapup', source));
  assert.deepEqual(settingsForBranch(refreshed, 'b-second').pricing.templates, []);
  const shared = validateBranding(saveTemplateList(refreshed, 'main', []));
  assert.deepEqual(settingsForBranch(shared, 'b-wrapup').pricing.templates, source);
  assert.deepEqual(shared.pricing.templates, []);
  assert.deepEqual(base.pricing.templates, source);
});
