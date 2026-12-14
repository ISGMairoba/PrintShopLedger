import { resolveWatermark, logoPosition, documentHeaderHtml } from './document-logos.mjs';
// A client comparison as a document: each priced option of one template, with only the details the
// client may see. Drawn by the same PDF code as quotations (A4, A5 or any page size).
import { poweredByLine, receiptBusiness, validLogo } from './business-branding.mjs';
import { currency } from './receipts.mjs';
import { computedSpecs, valueLabel } from './pricing-templates.mjs';
import { renameTerms } from './terms.mjs';

const longDate = (value) =>
  new Date(value).toLocaleDateString('en-NG', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
/** A short reference for the document, e.g. CMP-6F2A91C4. */
export const comparisonRef = (seed = crypto.randomUUID()) =>
  'CMP-' + String(seed).replace(/-/g, '').slice(0, 8).toUpperCase();

/** The columns available to share, limited to customer-visible specs and selling prices. */
export function comparisonColumns(template) {
  return [
    ...template.variables
      .filter((v) => v.clientVisible !== false)
      .map((v) => ({
        id: `input:${v.key}`,
        label: v.label,
        groupKey: v.key,
        value: (row) => valueLabel(v, row.inputs[v.key]),
      })),
    ...template.computed
      .filter((c) => c.clientVisible === true)
      .map((c) => ({
        id: `computed:${c.key}`,
        label: c.label,
        groupKey: '',
        value: (row) => computedSpecs({ computed: [c] }, row.outputs, true)[0]?.value ?? '',
      })),
    { id: 'total', label: 'Total price', groupKey: '', value: (row) => currency(row.amount) },
    { id: 'unit', label: 'Unit price', groupKey: '', value: (row) => currency(row.unit) },
  ];
}

/** A nonempty spec shared by every priced option. Selling prices always stay per option. */
export function commonComparisonValue(column, rows) {
  if (rows.length < 2 || column.id === 'total' || column.id === 'unit') return '';
  const first = column.value(rows[0]);
  return first && rows.every((row) => column.value(row) === first) ? first : '';
}

/** Partition selected specs by their values across the priced options. Prices always stay per option. */
export function comparisonLayout(template, rows, details = {}) {
  const columns = comparisonColumns(template).filter(
    (column) => !details.columns || details.columns.includes(column.id),
  );
  const common = [];
  const varying = [];
  for (const column of columns) {
    const value =
      details.commonMode === 'above' || details.commonMode === 'omit'
        ? commonComparisonValue(column, rows)
        : '';
    if (value) {
      if (details.commonMode === 'above') common.push({ label: column.label, value });
    } else varying.push(column);
  }
  return { common, varying };
}

/**
 * template: the pricing template. rows: [{ inputs (incl. quantity), amount (kobo), unit (kobo) }].
 * details may select columns and choose how to present common specs. When groupBy is selected,
 * rows should already be in group order.
 */
export function comparisonModel(template, rows, business, details = {}) {
  if (!rows.length || rows.some((r) => r.amount === undefined))
    throw Error('Compare prices first, and fix any option that cannot be priced.');
  const b = receiptBusiness(business),
    o = b.receiptPage;
  const now = details.now ?? new Date().toISOString();
  const ref = details.ref ?? comparisonRef();
  const { common, varying } = comparisonLayout(template, rows, details);
  if (!common.length && !varying.length) throw Error('Select at least one detail or price to share.');
  const specs = varying.filter((column) => column.id !== 'total' && column.id !== 'unit');
  const showTotal = varying.some((column) => column.id === 'total');
  const showUnit = varying.some((column) => column.id === 'unit');
  // A hidden or common variable must not reappear as a group heading.
  const group =
    details.groupBy && specs.some((column) => column.groupKey === details.groupBy)
      ? template.variables.find((v) => v.key === details.groupBy)
      : null;
  const sizes = new Map();
  if (group) for (const r of rows) sizes.set(r.inputs[group.key], (sizes.get(r.inputs[group.key]) ?? 0) + 1);
  const items = rows.map((r, n) => ({
    ...(group && (n === 0 || rows[n - 1].inputs[group.key] !== r.inputs[group.key])
      ? {
          heading: `${group.label}: ${valueLabel(group, r.inputs[group.key])} · ${sizes.get(r.inputs[group.key])} option${sizes.get(r.inputs[group.key]) === 1 ? '' : 's'}`,
        }
      : {}),
    id: String(n),
    ref: '',
    description: `Option ${n + 1}`,
    service: template.name,
    title: `Option ${n + 1}`,
    subtitle: template.name,
    meta: [
      ...specs.flatMap((column) => {
        const value = column.value(r);
        return value ? [`${column.label}: ${value}`] : [];
      }),
      ...(showUnit ? [`${currency(r.unit)} each`] : []),
    ],
    details: [],
    amount: showTotal ? currency(r.amount) : '',
    unitPrice: showUnit ? `${currency(r.unit)} each` : '',
    paidBefore: '',
    paidNow: '',
    balance: '',
    ok: true,
  }));
  const meta = [
    ['Reference', ref],
    ['Date', longDate(now)],
    details.customerName ? ['Customer', details.customerName] : null,
    details.customerPhone ? ['Phone', details.customerPhone] : null,
    details.preparedBy ? ['Prepared by', details.preparedBy] : null,
  ].filter(Boolean);
  return {
    business: {
      name: o.showBusinessName || !(o.showLogo && b.logo && validLogo(b.logo)) ? b.businessName : '',
      logoPosition: logoPosition(o.logoPosition),
      watermarkLogo: resolveWatermark(b),
      logo: o.showLogo && b.logo && validLogo(b.logo) ? b.logo : '',
      address: o.showAddress ? b.address : '',
      contacts: o.showContacts ? [b.phones, b.email, b.website, b.socials].filter(Boolean) : [],
      primary: b.primary || '#124b40',
      accent: b.accent || '#d9a126',
    },
    termsAndConditions: '',
    title: 'Price options',
    itemHeading: renameTerms('Option', b.terms),
    number: ref,
    date: longDate(now),
    paidOn: '',
    customer: { name: details.customerName ?? '', phone: details.customerPhone ?? '' },
    cashier: details.preparedBy ?? '',
    method: '',
    meta,
    show: { paidNow: false, balance: false, paidBefore: false },
    notices: [`${rows.length} options for ${template.name}. Choose one: prices are not added together.`],
    common,
    showAmount: showTotal,
    items,
    totals: [],
    account: [],
    note: details.note ?? '',
    adjustments: [],
    footer: `Prices are for the options shown and may change.${o.footer ? ' ' + o.footer : ''}`,
  };
}

/** The message sent with a shared comparison. */
export const comparisonMessage = (template, rows, businessName) =>
  `${businessName ? businessName + ': ' : ''}price options for ${template.name} (${rows.length} options). The PDF is attached.`;

/** WhatsApp styling: *bold*. Stray markers in names would bold or strike the wrong words, so drop them. */
const plain = (value) => String(value ?? '').replace(/[*_~`]/g, '');

/**
 * The comparison as plain text to paste into a chat, for clients who will not open a PDF.
 * Same options, order and selected client-visible details as the PDF.
 * WhatsApp shows *text* in bold; other apps show the stars, which still reads fine.
 */
export function comparisonText(template, rows, business, details = {}) {
  const m = comparisonModel(template, rows, business, details);
  const b = receiptBusiness(business);
  const lines = [];
  if (b.businessName) lines.push(`*${plain(b.businessName)}*`);
  lines.push(`*Price options: ${plain(template.name)}*`);
  lines.push(`${m.date} · Ref ${m.number}`);
  if (details.customerName) lines.push(`For: ${plain(details.customerName)}`);
  if (m.common.length) {
    lines.push('', '*Common to all options*');
    for (const { label, value } of m.common) lines.push(`${plain(label)}: ${plain(value)}`);
  }
  for (const item of m.items) {
    if (item.heading) lines.push('', `*${plain(item.heading)}*`);
    const specs = (item.unitPrice ? item.meta.slice(0, -1) : item.meta).map(plain);
    lines.push('', `*${item.title}${item.amount ? `: ${item.amount}` : ''}*`);
    if (specs.length) lines.push(specs.join(' · '));
    if (item.unitPrice) lines.push(item.unitPrice);
  }
  lines.push('', 'Choose one option: prices are not added together.');
  lines.push('Reply with the option number to go ahead. Prices may change.');
  const contact = [b.phones, b.email].filter(Boolean).map(plain).join(' · ');
  if (contact && b.receiptPage.showContacts) lines.push(contact);
  const credit = poweredByLine(business, 'shares');
  if (credit) lines.push('', `_${plain(credit)}_`);
  return lines.join('\n');
}
