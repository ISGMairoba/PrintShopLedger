// Printed job lists (job-sheet.mjs sheetModel) as a PDF or a picture: A4 with a table per job, or
// an 80 mm slip per job. Blank cells are drawn as lines to write on.
import { jsPDF } from 'jspdf';
import { registerPdfFonts, pdfText, PDF_FONT } from './pdf-common';
import type { DocSize } from './receipt-pdf';

type SheetRow = {
  stage: string;
  state: 'done' | 'now' | 'next';
  target: string;
  started: string;
  finished: string;
  qty: string;
  doneBy: string;
  assigned: string;
};
type SheetJob = {
  id: string;
  ref: string;
  item: string;
  quantity: number;
  size: string;
  customer: string;
  phone: string;
  stage: string;
  due: string;
  timeLeft: string;
  late: boolean;
  price: string;
  before: string;
  rows: SheetRow[];
};
export type SheetModel = {
  business: string;
  printedAt: string;
  printedBy: string;
  number: string;
  sortLabel: string;
  sections: { title: string; jobs: SheetJob[] }[];
};
type Doc = jsPDF;
type MakeDoc = (format: [number, number]) => Doc;

const makePdf: MakeDoc = (format) => {
  const doc = new jsPDF({ unit: 'mm', format, orientation: 'portrait' });
  registerPdfFonts(doc);
  return doc;
};
const printed = (m: SheetModel) =>
  new Intl.DateTimeFormat('en-NG', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(m.printedAt));

/** A4 (A5 is the same, smaller): a heading per part, then each job with its stage table. */
function drawPage(make: MakeDoc, m: SheetModel, a5: boolean) {
  const W = a5 ? 148 : 210;
  const H = a5 ? 210 : 297;
  const k = a5 ? 0.78 : 1;
  const L = 10;
  const R = W - 10;
  const doc = make([W, H]);
  let y = 0;
  let page = 1;
  const font = (size: number, style: 'normal' | 'bold' | 'italic' = 'normal') => {
    doc.setFont(PDF_FONT, style);
    doc.setFontSize(size * k);
  };
  const text = (value: string, x: number, at: number, align: 'left' | 'right' | 'center' = 'left') =>
    doc.text(pdfText(value), x, at, { align });
  const fit = (value: string, width: number) => {
    const lines = doc.splitTextToSize(pdfText(value), width) as string[];
    return lines.length > 1 ? `${lines[0].replace(/\s+\S*$/, '')}…` : (lines[0] ?? '');
  };
  const footer = () => {
    font(7);
    doc.setTextColor(110);
 ·  text(
 ·    `${m.business ? `${m.business}   ` : ''}Job list ${m.number}   page ${page}`,
      W / 2,
      H - 6,
      'center',
    );
    doc.setTextColor(0);
  };
  const header = (title: string, more: boolean) => {
    y = 12;
    font(13, 'bold');
    text(m.business || 'Job list', L, y);
    font(11, 'bold');
    text(more ? `${title} (continued)` : title, R, y, 'right');
    y += 5 * k;
    font(7.5);
    doc.setTextColor(90);
 ·  text(
 ·    `Printed ${printed(m)}${m.printedBy ? ` by ${m.printedBy}` : ''}   ${m.sortLabel}   ${m.number}`,
      L,
      y,
    );
    doc.setTextColor(0);
    y += 3 * k;
    doc.setDrawColor(0);
    doc.setLineWidth(0.4);
    doc.line(L, y, R, y);
    y += 5 * k;
  };
  const newPage = (title: string, more: boolean) => {
    footer();
    doc.addPage([W, H]);
    page += 1;
    header(title, more);
  };
  // Stage, Target, Started, Finished, Qty done, Done by, Sign.
  const widths = [34, 22, 27, 27, 17, 47, 16].map((w) => (w * (R - L)) / 190);
  const heads = ['Stage', 'Target', 'Started', 'Finished', 'Qty done', 'Done by', 'Sign'];
  const rowH = 7.5 * k;
  const jobHeight = (job: SheetJob) =>
    (job.before ? 4 : 0) * k + 15 * k + rowH * (job.rows.length + 0.8) + 5 * k;
  m.sections.forEach((section, si) => {
    if (si === 0) header(section.title, false);
    else newPage(section.title, false);
    if (!section.jobs.length) {
      font(9, 'italic');
      text('Nothing to do on this list.', L, y);
      y += 6;
    }
    for (const job of section.jobs) {
      if (y + jobHeight(job) > H - 12) newPage(section.title, true);
      // Number and item, then who it is for and when it is due.
      font(11, 'bold');
      text(job.ref, L, y);
      const refW = doc.getTextWidth(job.ref) + 3;
      font(10, 'bold');
      const due = job.due ? `Due ${job.due}${job.timeLeft ? ` · ${job.timeLeft}` : ''}` : 'No due date';
      const dueW = doc.getTextWidth(due) + 4;
 ·    text(
        fit(`${job.item} × ${job.quantity}${job.size ? `   ${job.size}` : ''}`, R - L - refW - dueW),
        L + refW,
        y,
      );
      if (job.late) doc.setTextColor(180, 0, 0);
      text(due, R, y, 'right');
      doc.setTextColor(0);
      y += 4.5 * k;
      font(8);
      const who = [job.customer, job.phone, `Now: ${job.stage}`, job.price].filter(Boolean).join(' · ');
      text(fit(who, R - L), L, y);
      y += 4 * k;
      if (job.before) {
        font(8, 'italic');
        text(job.before, L, y);
        y += 4 * k;
      }
      // The table.
      const top = y;
      const headH = 5 * k;
      doc.setFillColor(235, 235, 235);
      doc.rect(L, top, R - L, headH, 'F');
      font(7, 'bold');
      let x = L;
      heads.forEach((h, i) => {
        text(h, x + 1.2, top + headH - 1.5 * k);
        x += widths[i];
      });
      y = top + headH;
      for (const row of job.rows) {
        if (row.state === 'done') {
          doc.setFillColor(245, 245, 245);
          doc.rect(L, y, R - L, rowH, 'F');
        }
        const base = y + rowH - 2.4 * k;
        x = L;
        const cells = [
          row.stage + (row.state === 'now' ? ' (now)' : ''),
          row.target,
          row.started,
          row.finished,
          row.qty,
          row.state === 'done' ? row.doneBy : '',
          '',
        ];
        cells.forEach((cell, i) => {
          font(i === 0 ? 8.5 : 7.5, i === 0 && row.state !== 'done' ? 'bold' : 'normal');
          if (row.state === 'done' && i > 0) doc.setTextColor(70);
          if (cell) text(fit(cell, widths[i] - 2.4), x + 1.2, base);
          doc.setTextColor(0);
          x += widths[i];
        });
        // Not done yet: who it is assigned to, small, with room to write someone else.
        if (row.state !== 'done' && row.assigned) {
          font(6.5, 'italic');
          doc.setTextColor(110);
          const at = L + widths.slice(0, 5).reduce((a, b) => a + b, 0);
          text(fit(row.assigned, widths[5] - 2.4), at + 1.2, y + 2.6 * k);
          doc.setTextColor(0);
        }
        y += rowH;
        doc.setDrawColor(150);
        doc.setLineWidth(0.15);
        doc.line(L, y, R, y);
      }
      // Column lines and the box.
      doc.setDrawColor(120);
      doc.setLineWidth(0.2);
      x = L;
      for (const w of widths.slice(0, -1)) {
        x += w;
        doc.line(x, top, x, y);
      }
      doc.rect(L, top, R - L, y - top, 'S');
      y += 6 * k;
    }
  });
  footer();
  return doc;
}

/** 80 mm: one job after another, each stage with lines to write on. */
function drawRoll(doc: Doc, m: SheetModel) {
  const W = 80;
  const L = 4;
  const R = W - 4;
  let y = 6;
  const font = (size: number, style: 'normal' | 'bold' | 'italic' = 'normal') => {
    doc.setFont(PDF_FONT, style);
    doc.setFontSize(size);
  };
  const lines = (value: string, size: number, style: 'normal' | 'bold' | 'italic' = 'normal') => {
    font(size, style);
    const out = doc.splitTextToSize(pdfText(value), R - L) as string[];
    doc.text(out, L, y);
    y += out.length * size * 0.42;
  };
  const blank = (label: string, x: number, to: number) => {
    font(7.5);
    doc.text(pdfText(label), x, y);
    const from = x + doc.getTextWidth(pdfText(label)) + 1;
    doc.setDrawColor(120);
    doc.setLineWidth(0.15);
    doc.line(from, y + 0.6, to, y + 0.6);
  };
  const rule = () => {
    doc.setDrawColor(0);
    doc.setLineWidth(0.3);
    doc.setLineDashPattern([1, 1], 0);
    doc.line(L, y, R, y);
    doc.setLineDashPattern([], 0);
    y += 4;
  };
  lines(m.business || 'Job list', 11, 'bold');
  lines(`Printed ${printed(m)}${m.printedBy ? ` by ${m.printedBy}` : ''} · ${m.number}`, 7);
  y += 2;
  for (const section of m.sections) {
    rule();
    lines(section.title, 10, 'bold');
    if (!section.jobs.length) lines('Nothing to do on this list.', 8, 'italic');
    for (const job of section.jobs) {
      y += 1.5;
      lines(`${job.ref}  ${job.item} × ${job.quantity}${job.size ? ` · ${job.size}` : ''}`, 9.5, 'bold');
 ·    lines(
        job.due ? `Due ${job.due}${job.timeLeft ? `   ${job.timeLeft}` : ''}` : 'No due date',
        8,
        job.late ? 'bold' : 'normal',
      );
      lines([job.customer, job.phone, `Now: ${job.stage}`, job.price].filter(Boolean).join(' · '), 7.5);
      if (job.before) lines(job.before, 7.5, 'italic');
      y += 1;
      for (const row of job.rows) {
        if (row.state === 'done') {
          lines(`Done: ${row.stage} · ${row.finished}${row.doneBy ? ` · ${row.doneBy}` : ''}`, 7.5);
          continue;
        }
 ·      lines(
          `${row.stage}${row.state === 'now' ? ' (now)' : ''}${row.target ? `   target ${row.target}` : ''}`,
          8.5,
          'bold',
        );
        y += 3;
        blank(row.started ? `Started ${row.started}` : 'Started', L, 40);
        blank('Finished', 42, R);
        y += 5;
        blank('Qty', L, 22);
        blank(row.assigned ? `Done by (${row.assigned})` : 'Done by', 24, R);
        y += 5;
      }
      y += 1;
      rule();
    }
  }
  return y + 4;
}

function sheetDoc(m: SheetModel, size: DocSize, make: MakeDoc = makePdf) {
  if (size === 'roll') {
    const height = Math.max(80, Math.ceil(drawRoll(make([80, 4000]), m)));
    const doc = make([80, height]);
    drawRoll(doc, m);
    return doc;
  }
  return drawPage(make, m, size === 'a5');
}
const fileName = (m: SheetModel, size: DocSize) =>
  `Job-list-${m.number}${size === 'roll' ? '-80mm' : size === 'a5' ? '-A5' : ''}`;

/** The job list as a PDF on A4, A5 or an 80 mm roll. */
export const createJobSheetPdf = (m: SheetModel, size: DocSize = 'a4') => sheetDoc(m, size);
/** The job list as a picture (PNG), every page one under the other. */
export async function createJobSheetImage(m: SheetModel, size: DocSize = 'a4') {
  const { CanvasDoc, canvasPng, loadCanvasFonts } = await import('./canvas-doc');
  await loadCanvasFonts();
  let last: InstanceType<typeof CanvasDoc> | null = null;
  sheetDoc(m, size, (format) => {
    last = new CanvasDoc(format, new Map());
    return last as unknown as jsPDF;
  });
  return canvasPng(
    (last as unknown as InstanceType<typeof CanvasDoc>).render(10),
    `${fileName(m, size)}.png`,
  );
}
export const jobSheetFileName = fileName;
