import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chosenItemsLedger,
  ownPrices,
  sellsChosen,
  setLocalBranch,
  settingsForBranch,
  soldAt,
  tagNewRecords,
  validateBranches,
} from '../src/branches.mjs';

const settings = {
  businessType: 'print',
  features: { Quotations: false },
  branchPricing: 'perBranch',
  branches: [
    { id: 'main', name: 'Main', address: '', phone: '', archived: false },
    {
      id: 'b-shop000001',
      name: 'Shop',
      address: '',
      phone: '',
      archived: false,
      type: 'retail',
      prices: 'main',
      sells: 'chosen',
    },
    { id: 'b-press00001', name: 'Press', address: '', phone: '', archived: false },
  ],
};

test('each branch keeps what it does, its prices and the items it sells', () => {
  const out = validateBranches(settings.branches);
  assert.deepEqual(
    { type: out[1].type, prices: out[1].prices, sells: out[1].sells },
    { type: 'retail', prices: 'main', sells: 'chosen' },
  );
  assert.equal(out[2].sells, undefined);
  assert.throws(() => validateBranches([{ id: 'main', name: 'M', type: 'bakery' }]), /what each branch does/);
  // Main always uses the base prices, even with a selected catalogue.
  assert.deepEqual(
    validateBranches([{ id: 'main', name: 'M', prices: 'own', sells: 'chosen' }])[0].prices,
    undefined,
  );
});

test('prices: the branch’s own choice, else the business’s older setting', () => {
  assert.equal(ownPrices(settings, 'b-shop000001'), false);
  assert.equal(ownPrices(settings, 'b-press00001'), true);
  assert.equal(ownPrices(settings, 'main'), false);
  assert.equal(ownPrices({ ...settings, branchPricing: 'shared' }, 'b-press00001'), false);
});

test('a branch with its own type shows that type’s parts of the app', () => {
  const shop = settingsForBranch(settings, 'b-shop000001');
  assert.equal(shop.businessType, 'retail');
  assert.deepEqual(shop.features, {});
  assert.equal(settingsForBranch(settings, 'b-press00001'), settings);
});

test('a branch selling chosen items sees only those and the materials they use', () => {
  const ledger = {
    services: [
      { id: 's1', description: 'Pen', materialId: 'm1', soldAt: ['b-shop000001'] },
      { id: 's2', description: 'Banner', materialId: 'm2' },
    ],
    materials: [
      { id: 'm1', name: 'Pens', available: 0 },
      { id: 'm2', name: 'Flex', available: 0 },
      { id: 'm3', name: 'Ink', available: 4 },
    ],
  };
  assert.equal(sellsChosen(settings, 'b-shop000001'), true);
  assert.equal(soldAt(settings, ledger.services[1], 'b-press00001'), true);
  const view = chosenItemsLedger(ledger, settings, 'b-shop000001');
  assert.deepEqual(
    view.services.map((s) => [s.id, !!s.archived]),
    [
      ['s1', false],
      ['s2', true],
    ],
  );
  assert.deepEqual(
    view.materials.filter((m) => !m.hiddenHere).map((m) => m.id),
    ['m1', 'm3'],
  );
  assert.equal(chosenItemsLedger(ledger, settings, 'b-press00001'), ledger);
});

test('an item added at a branch selling chosen items is sold there', () => {
  setLocalBranch('b-shop000001', true);
  const before = { services: [{ id: 's1' }] };
  const after = { services: [{ id: 's1' }, { id: 's2' }] };
  assert.deepEqual(tagNewRecords(before, after).services[1].soldAt, ['b-shop000001']);
  setLocalBranch('main');
});

test('each branch or store can have its own minimum stock', async () => {
  const { minimumAt, withLocationMinimums, validateStockMinimums } = await import('../src/branches.mjs');
  const { lowAtOtherLocations } = await import('../src/low-stock-locations.mjs');
  const id = '11111111-1111-1111-1111-111111111111';
  const s = { stockMinimums: validateStockMinimums({ 'b-shop000001': { [id]: 5 }, main: { [id]: 9 } }) };
  assert.deepEqual(Object.keys(s.stockMinimums), ['b-shop000001']);
  const paper = { id, name: 'Paper', minimumStock: 50, available: 8 };
  assert.equal(minimumAt(s, paper, 'b-shop000001'), 5);
  assert.equal(minimumAt(s, paper, 'main'), 50);
  const view = withLocationMinimums({ materials: [paper] }, s, 'b-shop000001');
  assert.equal(view.materials[0].minimumHere, 5);
  assert.equal(view.materials[0].minimumStock, 50, 'the item’s own minimum is kept for editing');
  const low = lowAtOtherLocations(
    [paper],
    [
      { materialId: id, location: 'main', available: 40 },
      { materialId: id, location: 'b-shop000001', available: 8 },
    ],
    'b-other00001',
    [
      { id: 'main', name: 'Main' },
      { id: 'b-shop000001', name: 'Shop' },
    ],
    s,
  );
  assert.deepEqual(
    low.map((r) => [r.location, r.minimum]),
    [['main', 50]],
  );
});

test('customers by branch: worked here, own credit limit, own customers only', async () => {
  const { branchCustomersLedger, setLocalBranch, tagNewRecords } = await import('../src/branches.mjs');
  const shared = {
    branches: [
      { id: 'main', name: 'Main' },
      { id: 'b-shop000001', name: 'Shop' },
    ],
  };
  const ledger = {
    customers: [
      { id: 'c1', name: 'Ada', creditLimit: 5000, creditLimits: { 'b-shop000001': 2000 } },
      { id: 'c2', name: 'Bayo', creditLimit: 1000, branchId: 'b-shop000001' },
      { id: 'c3', name: 'Chi', creditLimit: 1000 },
    ],
    jobs: [{ id: 'j1', customerId: 'c1' }],
    checkouts: [],
    payments: [],
    quotations: [],
  };
  const view = branchCustomersLedger(ledger, shared, 'b-shop000001');
  assert.deepEqual(
    view.customers.map((c) => [c.id, c.workedHere, c.creditLimit, c.baseCreditLimit]),
    [
      ['c1', true, 2000, 5000],
      ['c2', true, 1000, 1000],
      ['c3', false, 1000, 1000],
    ],
  );
  const own = { branches: [shared.branches[0], { ...shared.branches[1], customers: 'own' }] };
  assert.deepEqual(
    branchCustomersLedger(ledger, own, 'b-shop000001').customers.map((c) => c.id),
    ['c1', 'c2'],
  );
  assert.equal(branchCustomersLedger(ledger, shared, 'main').customers[0].creditLimit, 5000);
  // Added to the branch by phone number from another branch.
  const linked = {
    ...ledger,
    customers: [...ledger.customers, { id: 'c4', name: 'Dayo', linkedBranches: ['b-shop000001'] }],
  };
  assert.deepEqual(
    branchCustomersLedger(linked, own, 'b-shop000001').customers.map((c) => c.id),
    ['c1', 'c2', 'c4'],
  );
  setLocalBranch('b-shop000001');
  const after = tagNewRecords({ customers: [] }, { customers: [{ id: 'c9' }] });
  assert.equal(after.customers[0].branchId, 'b-shop000001');
  setLocalBranch('main');
});

test('a branch can keep its own receipts, dropdowns & workflow and job settings', async () => {
  const { defaultBranding, validateBranding } = await import('../src/business-branding.mjs');
  const { settingsForBranch, setBranchSettings, ownsGroup } = await import('../src/branches.mjs');
  const s = validateBranding({
    ...defaultBranding(),
    businessName: 'X',
    branches: [
      { id: 'main', name: 'Main', address: '', phone: '', archived: false },
      { id: 'b-shop000001', name: 'Shop', address: '', phone: '', archived: false },
    ],
  });
  s.branchSettings = setBranchSettings(s, 'b-shop000001', 'receipts', {
    receipt: { ...s.receipt, footer: 'Thank you, Shop' },
  });
  s.branchSettings = setBranchSettings(s, 'b-shop000001', 'workflow', {
    options: { ...s.options, expenseCategories: ['Fuel', 'Rent'] },
  });
  const saved = validateBranding(s);
  assert.equal(ownsGroup(saved, 'b-shop000001', 'receipts'), true);
  assert.equal(ownsGroup(saved, 'b-shop000001', 'jobs'), false);
  const shop = settingsForBranch(saved, 'b-shop000001');
  assert.equal(shop.receipt.footer, 'Thank you, Shop');
  assert.deepEqual(shop.options.expenseCategories, ['Fuel', 'Rent']);
  assert.deepEqual(
    shop.options.paymentMethods,
    saved.options.paymentMethods,
    'payment methods stay the business’s',
  );
  assert.notEqual(settingsForBranch(saved, 'main').receipt.footer, 'Thank you, Shop');
  // Going back to the whole business's.
  saved.branchSettings = setBranchSettings(saved, 'b-shop000001', 'receipts', null);
  assert.equal(ownsGroup(saved, 'b-shop000001', 'receipts'), false);
  // A closed-down branch id is dropped.
  assert.deepEqual(
    validateBranding({ ...saved, branchSettings: { 'b-gone000001': { receipts: {} } } }).branchSettings,
    {},
  );
});

test('a branch can customise colours and email while inheriting its trading name', async () => {
  const { defaultBranding, validateBranding } = await import('../src/business-branding.mjs');
  const { settingsForBranch, setBranchSettings, branchSettingGroup } = await import('../src/branches.mjs');
  assert.equal(branchSettingGroup('businessName'), 'profile');
  assert.equal(branchSettingGroup('branchAccess'), null);
  assert.equal(branchSettingGroup('pageAccess'), null);
  assert.equal(branchSettingGroup('primary'), 'appearance');
  const s = validateBranding({
    ...defaultBranding(),
    businessName: 'X',
    branches: [
      { id: 'main', name: 'Main', address: '', phone: '', archived: false },
      { id: 'b-shop000001', name: 'Shop', address: '', phone: '', archived: false },
    ],
  });
  s.branchSettings = setBranchSettings(s, 'b-shop000001', 'appearance', {
    primary: '#7a1f5c',
    accent: '#f0b400',
  });
  s.branchSettings = setBranchSettings(s, 'b-shop000001', 'profile', { email: 'shop@example.com' });
  const saved = validateBranding(s);
  const shop = settingsForBranch(saved, 'b-shop000001');
  assert.equal(shop.primary, '#7a1f5c');
  assert.equal(shop.email, 'shop@example.com');
  assert.equal(shop.businessName, 'X');
  assert.notEqual(settingsForBranch(saved, 'main').primary, '#7a1f5c');
});

test('Money moved between branches shows at both, naming the other branch’s account', async () => {
  const { branchLedger } = await import('../src/branches.mjs');
  const ledger = {
    moneyAccounts: [
      { id: 'a-main', name: 'Cash', branch: 'main' },
      { id: 'a-zoo', name: 'Cash, Zoo Road', branch: 'b-zoo0000001' },
      { id: 'a-gari', name: 'Cash, Sabon Gari', branch: 'b-gari000001' },
    ],
    accountEntries: [
      { id: 'e1', action: 'transfer', accountId: 'a-main', toAccountId: 'a-zoo', amount: 500 },
      { id: 'e2', action: 'transfer', accountId: 'a-gari', toAccountId: 'a-main', amount: 300 },
    ],
  };
  const zoo = branchLedger(ledger, 'b-zoo0000001');
  assert.deepEqual(
    zoo.moneyAccounts.map((a) => a.id),
    ['a-zoo'],
  );
  assert.deepEqual(
    zoo.accountEntries.map((e) => e.id),
    ['e1'],
  );
  assert.deepEqual(zoo.otherBranchAccounts, [{ id: 'a-main', name: 'Cash', branch: 'main' }]);
  const main = branchLedger(ledger, 'main');
  assert.deepEqual(
    main.accountEntries.map((e) => e.id),
    ['e1', 'e2'],
  );
  assert.deepEqual(
    main.otherBranchAccounts.map((a) => a.id),
    ['a-zoo', 'a-gari'],
  );
});

test('Viewing another branch counts that branch’s wallet, not the device’s', async () => {
  const { branchLedger, setLocalBranch } = await import('../src/branches.mjs');
  const { walletBalance } = await import('../src/checkout.mjs');
  setLocalBranch('main');
  const ledger = {
    payments: [
      { id: 'p1', customerId: 'c', walletAdded: 5000, branchId: 'b-zoo0000001' },
      { id: 'p2', customerId: 'c', walletAdded: 700 },
    ],
  };
  assert.equal(walletBalance(branchLedger(ledger, 'b-zoo0000001'), 'c'), 5000);
  assert.equal(walletBalance(branchLedger(ledger, 'main'), 'c'), 700);
  assert.equal(walletBalance(ledger, 'c'), 700);
});

test('AUD-30: another location’s view counts its stock; this device keeps its own', async () => {
  const { branchLedger, setLocalBranch } = await import('../src/branches.mjs');
  setLocalBranch('main');
  const ledger = {
    materials: [
      { id: 'paper', name: 'Paper', available: 40 },
      { id: 'ink', name: 'Ink', available: 3 },
    ],
    locationStock: [
      { id: 'paper:main', materialId: 'paper', location: 'main', available: 40 },
      { id: 'paper:b-zoo0000001', materialId: 'paper', location: 'b-zoo0000001', available: 12 },
    ],
  };
  const zoo = branchLedger(ledger, 'b-zoo0000001');
  assert.deepEqual(
    zoo.materials.map((m) => m.available),
    [12, 0],
  );
  // The device's own location: its stock as it stands, unsent work included.
  assert.deepEqual(
    branchLedger({ ...ledger, materials: [{ ...ledger.materials[0], available: 38 }] }, 'main').materials.map(
      (m) => m.available,
    ),
    [38],
  );
  // At a branch, viewing main counts main's stock from the server.
  setLocalBranch('b-zoo0000001');
  assert.deepEqual(
    branchLedger({ ...ledger, materials: [{ ...ledger.materials[0], available: 12 }] }, 'main').materials.map(
      (m) => m.available,
    ),
    [40],
  );
  setLocalBranch('main');
});

test('Main and linked sales branches can share one selected catalogue without sharing stock', () => {
  const branches = validateBranches([
    { id: 'main', name: 'Main', sells: 'chosen' },
    { id: 'b-print01', name: 'Print', inheritFrom: 'main', sells: 'inherit' },
    { id: 'b-print02', name: 'Second', inheritFrom: 'b-print01', sells: 'inherit' },
    { id: 'b-other01', name: 'Independent', inheritFrom: 'main' },
  ]);
  const item = { id: 'pen', soldAt: ['main'] };
  const other = { id: 'bag', soldAt: ['b-print02'] };
  for (const id of ['main', 'b-print01', 'b-print02']) {
    assert.equal(soldAt({ branches }, item, id), true);
    assert.equal(soldAt({ branches }, other, id), false);
    const view = chosenItemsLedger({ services: [item, other], materials: [] }, { branches }, id);
    assert.equal(view.services[1].notSoldHere, true);
    assert.equal(other.archived, undefined);
  }
  assert.equal(soldAt({ branches }, other, 'b-other01'), true);
  branches[1].sells = 'all';
  assert.equal(soldAt({ branches }, other, 'b-print02'), true);
  assert.throws(() => validateBranches([{ id: 'main', name: 'Main', sells: 'inherit' }]), /parent/);
});

test('new items on a selected Main catalogue keep explicit selections on replay', () => {
  setLocalBranch('main', true);
  try {
    const next = tagNewRecords({ services: [] }, { services: [{ id: 'new' }, { id: 'other', soldAt: [] }] });
    assert.deepEqual(
      next.services.map((s) => s.soldAt),
      [['main'], []],
    );
  } finally {
    setLocalBranch('main');
  }
});

test('wallet transfers default off and require sales branches with shared customers', () => {
  const out = validateBranches([
    { id: 'main', name: 'Main' },
    { id: 'b-studio', name: 'Studio', walletTransfers: true },
    { id: 'b-other1', name: 'Private', customers: 'own', walletTransfers: true },
    { id: 'b-store1', name: 'Warehouse', kind: 'store', walletTransfers: true },
  ]);
  assert.deepEqual(
    out.map((b) => !!b.walletTransfers),
    [false, true, false, false],
  );
});

test('transfer legs cannot be corrected as independent payments', async () => {
  const { correctablePayment } = await import('../src/payment-correction.mjs');
  const payment = {
    amount: 0,
    method: 'Other',
    reference: 'Wallet ' + crypto.randomUUID(),
    methodLabel: 'Credit to Studio',
  };
  assert.equal(correctablePayment(payment), false);
  assert.equal(correctablePayment({ ...payment, methodLabel: 'Other' }), true);
});
