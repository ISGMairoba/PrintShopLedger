import { validCovers } from './expense-periods.mjs';
import { ADVANCE_SOURCE, payeeAdvances } from './money-moves.mjs';
import { normalizeLedger, validateMaterial } from './materials.mjs';
import { materialCode, materialSnapshot } from './material-display.mjs';
export const expenseCategories = [
  'Materials',
  'Electricity',
  'Fuel',
  'Rent',
  'Wages',
  'Maintenance',
  'Delivery',
  'Outsourcing',
  'Internet / phone',
  'Other',
];
export const expenseSources = ['Business cash', 'Business bank account', 'Personal funds', 'Other'];
export const expenseCode = (id, expenses = []) => materialCode(id, expenses).replace('MAT-', 'EXP-');
export const expensePaid = (expense) => expense.payments.reduce((sum, payment) => sum + payment.amount, 0);
export const expenseStatus = (expense) =>
  expense.voided
    ? 'Voided'
    : expensePaid(expense) === expense.amount
      ? 'Paid'
      : expensePaid(expense)
        ? 'Partly paid'
        : 'Unpaid';
// The Unpaid filter lists every expense contributing to the unpaid summary.
export function matchesExpenseStatus(state, filter) {
  if (filter === 'all') return true;
  if (filter === 'active') return state !== 'Voided';
  if (filter === 'Unpaid') return state === 'Unpaid' || state === 'Partly paid';
  if (filter === 'nonePaid') return state === 'Unpaid';
  return filter === state;
}
export const expenseDay = (value) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
function date(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw Error('Choose a valid date.');
}
/** A time on the chosen day (Lagos). Missing → null (records saved by older app versions). */
export function dayTime(value, day, label = 'Time') {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value) || Number.isNaN(Date.parse(value)))
    throw Error(`${label} is not valid.`);
  if (expenseDay(value) !== day) throw Error(`${label} must be on the chosen day.`);
  return value;
}
/** Lagos wall-clock "YYYY-MM-DDTHH:mm" for a datetime-local box, and back to an ISO time. */
export const lagosLocal = (iso) => new Date(Date.parse(iso) + 3600000).toISOString().slice(0, 16);
export const fromLagosLocal = (local) => new Date(`${local}:00+01:00`).toISOString();
/** When an expense or payment happened: its time when saved with one, otherwise its day. */
export const expenseWhen = (item) => item.incurredAt ?? item.incurredOn;
export const paymentWhen = (payment) => payment.paidAt ?? payment.paidOn;
function text(value, label, max, required = false) {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim()))
    throw Error(`${label} ${required ? 'is required and' : 'must be'} up to ${max} characters.`);
  return value.trim();
}
function amount(value) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 100000000000)
    throw Error('Enter an amount greater than zero, with at most two decimal places.');
}
/** advance: for a new payment, { ledger, payeeId } so it may be taken from the payee's advance. */
function payment(data, audit, advance = null) {
  if (!data?.id) throw Error('Payment identifier is required.');
  amount(data.amount);
  date(data.paidOn);
  const fromAdvance = !!advance && data.source === ADVANCE_SOURCE;
  if (
    !['Cash', 'POS', 'Transfer', 'Other'].includes(data.method) ||
    !(expenseSources.includes(data.source) || fromAdvance)
  )
    throw Error('Choose a payment method and source.');
  if (fromAdvance) {
    if (!advance.payeeId) throw Error('Choose the payee to pay from their advance.');
    if (data.accountId) throw Error('A payment from an advance does not come from an account.');
    if (data.amount > (payeeAdvances(advance.ledger)[advance.payeeId] ?? 0))
      throw Error('That is more than the advance held with this payee.');
  }
  return {
    id: data.id,
    amount: data.amount,
    paidOn: data.paidOn,
    paidAt: dayTime(data.paidAt, data.paidOn, 'Payment time'),
    method: data.method,
    ...(data.methodLabel ? { methodLabel: text(data.methodLabel, 'Payment method', 80, true) } : {}),
    ...(data.accountId ? { accountId: data.accountId } : {}),
    source: data.source,
    reference: text(data.reference, 'Reference', 160),
    createdBy: audit.modifiedBy,
    createdByLabel: audit.modifiedByLabel,
    createdAt: audit.modifiedAt,
  };
}
export function stockDeltas(existing, lines, voided = false) {
  const old = new Map((existing?.materials ?? []).map((line) => [line.materialId, line.quantity]));
  const next = new Map((voided ? [] : lines).map((line) => [line.materialId, line.quantity]));
  return [...new Set([...old.keys(), ...next.keys()])]
    .sort()
    .map((materialId) => ({
      materialId,
      quantity: Math.round(((next.get(materialId) ?? 0) - (old.get(materialId) ?? 0)) * 1000) / 1000,
    }))
    .filter((line) => line.quantity !== 0);
}
/** The orders an expense was for: up to 20 jobs of this business, each once; none for stock purchases. */
export function expenseJobIds(ledger, ids, materials = []) {
  if (!Array.isArray(ids) || ids.length > 20 || ids.some((id) => typeof id !== 'string'))
    throw Error('Link the expense to up to 20 orders.');
  if (new Set(ids).size !== ids.length) throw Error('Link each order once.');
  if (ids.length && materials.length)
    throw Error(
      'A stock purchase reaches orders through the materials they use, so it is not linked to orders.',
    );
  for (const id of ids)
    if (!ledger.jobs.some((j) => j.id === id)) throw Error('A linked order was not found.');
  return ids;
}
/**
 * The restocks an expense is for (delivery, clearance…): up to 20 stock-history lines of restocks with
 * a supplier price. Its cost joins theirs (actual-cost.mjs). Not with orders or stock lines.
 */
export function expenseRestockIds(ledger, ids, jobIds = [], materials = []) {
  if (!Array.isArray(ids) || ids.length > 20 || ids.some((id) => typeof id !== 'string'))
    throw Error('Link the expense to up to 20 restocks.');
  if (!ids.length) return ids;
  if (new Set(ids).size !== ids.length) throw Error('Link each restock once.');
  if (jobIds.length) throw Error('Link an expense to orders or to restocks, not both.');
  if (materials.length) throw Error('A stock purchase is not linked to restocks.');
  for (const id of ids)
    if (
      !(ledger.materialHistory ?? []).some(
        (h) => h.id === id && h.action === 'material.stock_added' && h.after?.cost,
      )
    )
      throw Error('A linked restock was not found (only restocks with a supplier price can be linked).');
  return ids;
}
export function makeExpenseEvent(kind, data, existing, actor, id = () => crypto.randomUUID()) {
  const lines =
    kind === 'expense.voided'
      ? []
      : kind === 'expense.payment_recorded' || kind === 'expense.payment_corrected'
        ? existing.materials
        : data.materials;
  const stockIds = Object.fromEntries(
    stockDeltas(existing, lines, kind === 'expense.voided').map((line) => [line.materialId, id()]),
  );
  return {
    id: id(),
    kind,
    data: {
      ...data,
      id: existing?.id ?? data.id ?? id(),
      baseVersion: existing?.version,
      stockIds,
      modifiedBy: actor.id,
      modifiedByLabel: actor.label,
      modifiedAt: new Date().toISOString(),
    },
  };
}
const canonical = (value) =>
  JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );
export function applyExpenseEvent(input, event) {
  const ledger = normalizeLedger(input),
    data = event.data;
  if (
    !event.id ||
    !data.id ||
    !data.modifiedBy ||
    !data.modifiedAt ||
    Number.isNaN(Date.parse(data.modifiedAt))
  )
    throw Error('Expense identity and audit information are required.');
  const seen = ledger.expenseHistory.find((entry) => entry.id === event.id);
  if (seen) {
    if (canonical(seen.event) !== canonical(event))
      throw Error('Operation ID already used for different data.');
    return ledger;
  }
  const existing = ledger.expenses.find((item) => item.id === data.id);
  if (
    data.payeeId &&
    !(ledger.payees ?? []).some((p) => p.id === data.payeeId && (!p.archived || existing?.payeeId === p.id))
  )
    throw Error('Choose an active payee from this business.');
  if (
    data.payment?.accountId &&
    !(ledger.moneyAccounts ?? []).some(
      (a) =>
        a.id === data.payment.accountId && !a.archived && !a.hidden && data.payment.paidOn >= a.openingDate,
    )
  )
    throw Error('Choose an active payment account with a valid opening date.');
  const audit = {
    modifiedBy: data.modifiedBy,
    modifiedByLabel: data.modifiedByLabel ?? data.modifiedBy,
    modifiedAt: data.modifiedAt,
    lastEventId: event.id,
  };
  if (event.kind === 'expense.created') {
    if (existing) throw Error('Expense ID already exists.');
  } else {
    if (!existing) throw Error('Expense not found.');
    if (data.baseVersion !== existing.version)
      throw Error('This expense changed elsewhere. Review the business version.');
    if (existing.voided) throw Error('A voided expense cannot be changed.');
  }
  let next;
  if (event.kind === 'expense.created' || event.kind === 'expense.updated') {
    amount(data.amount);
    date(data.incurredOn);
    const lines = data.materials;
    if (
      !Array.isArray(lines) ||
      lines.length > 50 ||
      new Set(lines.map((line) => line.materialId)).size !== lines.length
    )
      throw Error('Choose each material once, with a maximum of 50 materials.');
    const materials = lines.map((line) => {
      const material = ledger.materials.find((item) => item.id === line.materialId);
      if (!material) throw Error('Choose a material from this business.');
      const old = existing?.materials.find((item) => item.materialId === line.materialId);
      text(line.measurementUnit, 'Measurement unit', 40, true);
      if (material.archived && (!old || old.quantity !== line.quantity))
        throw Error('Restore this material before changing its purchased quantity.');
      if (line.measurementUnit !== material.measurementUnit && (!old || old.quantity !== line.quantity))
        throw Error('Material unit changed. Review the quantity before saving.');
      validateMaterial({ ...material, available: line.quantity });
      if (line.quantity <= 0) throw Error('Purchased quantity must be greater than zero.');
      return {
        materialId: material.id,
        name: old?.name ?? material.name,
        measurementUnit: line.measurementUnit,
        quantity: line.quantity,
        ...(line.amount !== undefined && line.amount !== null ? { amount: line.amount } : {}),
      };
    });
    // What each material cost (Actual cost method): on every line or none, adding up to the total.
    const priced = materials.filter((line) => line.amount !== undefined);
    if (priced.length) {
      if (priced.length !== materials.length) throw Error('Enter an amount for every material, or for none.');
      if (priced.some((line) => !Number.isSafeInteger(line.amount) || line.amount < 0))
        throw Error('Enter each material’s amount in naira.');
      if (priced.reduce((n, line) => n + line.amount, 0) !== data.amount)
        throw Error('The materials’ amounts must add up to the expense amount.');
    }
    const payments =
      existing?.payments ??
      (data.payment ? [payment(data.payment, audit, { ledger, payeeId: data.payeeId || '' })] : []);
    next = {
      ...existing,
      id: data.id,
      description: text(data.description, 'Description', 500, true),
      category: text(data.category, 'Category', 80, true),
      incurredOn: data.incurredOn,
      incurredAt: dayTime(data.incurredAt, data.incurredOn),
      amount: data.amount,
      payeeId: data.payeeId === undefined ? (existing?.payeeId ?? '') : data.payeeId,
      jobIds: expenseJobIds(
        ledger,
        data.jobIds === undefined ? (existing?.jobIds ?? []) : data.jobIds,
        materials,
      ),
      // The period it covers (profit & loss spreads it by day; expense-periods.mjs); null: its own day.
      covers:
        data.covers === undefined ? (existing?.covers ?? null) : validCovers(data.covers, data.incurredOn),
      restockIds: expenseRestockIds(
        ledger,
        data.restockIds === undefined ? (existing?.restockIds ?? []) : data.restockIds,
        data.jobIds === undefined ? (existing?.jobIds ?? []) : data.jobIds,
        materials,
      ),
      payee: text(data.payee, 'Paid to', 160),
      note: text(data.note, 'Note', 1000),
      receiptReference: text(data.receiptReference, 'Receipt reference', 160),
      materials,
      payments,
      voided: false,
      voidReason: '',
      version: (existing?.version ?? 0) + 1,
      createdBy: existing?.createdBy ?? data.modifiedBy,
      createdByLabel: existing?.createdByLabel ?? audit.modifiedByLabel,
      createdAt: existing?.createdAt ?? data.modifiedAt,
      ...audit,
    };
    if (expensePaid(next) > next.amount)
      throw Error('Expense amount cannot be less than its recorded payments.');
    if (existing && data.payment) throw Error('Record additional payments using Record payment.');
  } else if (event.kind === 'expense.payment_recorded') {
    const p = payment(data.payment, audit, { ledger, payeeId: existing.payeeId || '' });
    if (existing.payments.some((item) => item.id === p.id)) throw Error('Payment ID already used.');
    next = { ...existing, payments: [...existing.payments, p], version: existing.version + 1, ...audit };
    if (expensePaid(next) > next.amount) throw Error('Payment exceeds the outstanding expense amount.');
  } else if (event.kind === 'expense.payment_corrected') {
    const reason = text(data.reason, 'Reason', 500, true);
    const old = existing.payments.find((item) => item.id === data.paymentId);
    if (!old) throw Error('Payment not found.');
    const { corrections = [], ...before } = old;
    const correction = {
      reason,
      correctedBy: audit.modifiedBy,
      correctedByLabel: audit.modifiedByLabel,
      correctedAt: audit.modifiedAt,
      before,
    };
    if (data.remove) {
      next = {
        ...existing,
        payments: existing.payments.filter((item) => item.id !== old.id),
        removedPayments: [
          ...(existing.removedPayments ?? []),
          { ...old, corrections: [...corrections, correction], removedAt: audit.modifiedAt },
        ],
        version: existing.version + 1,
        ...audit,
      };
    } else {
      const fixed = payment({ ...data.payment, id: old.id }, audit);
      const kept = {
        ...fixed,
        createdBy: old.createdBy,
        createdByLabel: old.createdByLabel,
        createdAt: old.createdAt,
        corrections: [...corrections, correction],
      };
      next = {
        ...existing,
        payments: existing.payments.map((item) => (item.id === old.id ? kept : item)),
        version: existing.version + 1,
        ...audit,
      };
    }
    if (expensePaid(next) > next.amount) throw Error('Payments cannot exceed the expense amount.');
  } else if (event.kind === 'expense.voided') {
    next = {
      ...existing,
      voided: true,
      voidReason: text(data.reason, 'Void reason', 500, true),
      version: existing.version + 1,
      ...audit,
    };
  } else throw Error('Unknown expense operation.');
  const deltas =
    event.kind === 'expense.payment_recorded' || event.kind === 'expense.payment_corrected'
      ? []
      : stockDeltas(existing, next.materials, next.voided);
  if (
    !data.stockIds ||
    Object.keys(data.stockIds).length !== deltas.length ||
    new Set(Object.values(data.stockIds)).size !== deltas.length
  )
    throw Error('Stock update identifiers are incomplete.');
  // Stock bought with its amount entered is a priced restock (the part for the quantity added).
  const pricedCost = (expense, delta) => {
    const line = expense.materials?.find((item) => item.materialId === delta.materialId);
    if (expense.voided || !(delta.quantity > 0) || !line || line.amount === undefined || !(line.quantity > 0))
      return {};
    return { cost: { supplierPrice: Math.round((line.amount * delta.quantity) / line.quantity) } };
  };
  let materials = ledger.materials,
    materialHistory = ledger.materialHistory;
  for (const delta of deltas) {
    const before = materials.find((item) => item.id === delta.materialId);
    const stockId = data.stockIds[delta.materialId];
    const oldLine = existing?.materials.find((item) => item.materialId === delta.materialId);
    if (oldLine && oldLine.measurementUnit !== before?.measurementUnit)
      throw Error('Material unit changed. Restore the original unit before adjusting this purchase.');
    if (!before || !stockId || stockId === event.id || materialHistory.some((item) => item.id === stockId))
      throw Error('Stock update identifier is invalid.');
    const after = {
      ...before,
      available: Math.round((before.available + delta.quantity) * 1000) / 1000,
      version: before.version + 1,
      ...audit,
      lastEventId: stockId,
    };
    validateMaterial(after);
    materials = materials.map((item) => (item.id === after.id ? after : item));
    materialHistory = [
      ...materialHistory,
      {
        id: stockId,
        expenseId: next.id,
        materialId: after.id,
        materialName: after.name,
        measurementUnit: after.measurementUnit,
        action: 'material.expense_stock_changed',
        beforeAvailable: before.available,
        afterAvailable: after.available,
        reason:
          `${next.voided ? 'Voided purchase' : existing ? 'Purchase correction' : 'Purchase restocking'} · ${expenseCode(next.id)}${next.voided ? ' · ' + next.voidReason : ''}`.slice(
            0,
            500,
          ),
        changedBy: audit.modifiedBy,
        changedByLabel: audit.modifiedByLabel,
        changedAt: audit.modifiedAt,
        before: materialSnapshot(before),
        after: { ...materialSnapshot(after), ...pricedCost(next, delta) },
        detailsComplete: true,
      },
    ];
  }
  return {
    ...ledger,
    materials,
    materialHistory,
    expenses: existing
      ? ledger.expenses.map((item) => (item.id === next.id ? next : item))
      : [...ledger.expenses, next],
    expenseHistory: [
      ...ledger.expenseHistory,
      {
        id: event.id,
        expenseId: next.id,
        action: event.kind,
        before: existing ?? null,
        after: next,
        changedBy: audit.modifiedBy,
        changedByLabel: audit.modifiedByLabel,
        changedAt: audit.modifiedAt,
        event,
      },
    ],
  };
}
export function expenseSummary(ledger, from = '', to = '') {
  const within = (day) => (!from || day >= from) && (!to || day <= to);
  const active = ledger.expenses.filter((item) => !item.voided && within(item.incurredOn));
  const incurred = active.reduce((sum, item) => sum + item.amount, 0);
  const paid = ledger.expenses.reduce(
    (sum, item) =>
      sum + item.payments.filter((p) => within(p.paidOn)).reduce((total, p) => total + p.amount, 0),
    0,
  );
  // A device keeping recent history only holds the sales of the days it left out as daily totals.
  const carried = Object.entries(ledger.historySummary?.daily ?? {}).reduce(
    (sum, [day, totals]) => (within(day) ? sum + (totals.sales ?? 0) : sum),
    0,
  );
  const sales =
    carried +
    ledger.jobs
      .filter((item) => within(expenseDay(item.createdAt)))
      .reduce((sum, item) => sum + item.amount, 0);
  return {
    incurred,
    paid,
    unpaid: active.reduce((sum, item) => sum + item.amount - expensePaid(item), 0),
    sales,
    result: sales - incurred,
  };
}
