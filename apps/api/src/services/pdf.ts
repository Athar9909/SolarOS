import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { db } from '../db/store.js';
import type { Invoice, Payment, Quotation } from '../db/types.js';
import { config } from '../lib/config.js';
import { istDate } from '../lib/time.js';

// Built-in PDF fonts have no ₹ glyph, so PDFs use "Rs." with Indian digit grouping.
const num = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs = (paise: number) => `Rs. ${num.format(paise / 100)}`;
const GREEN = '#15803d';
const SLATE = '#334155';
const MUTED = '#64748b';

function render(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: 'Solar CRM sample document', Producer: 'Solar CRM POC' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

function header(doc: PDFKit.PDFDocument, title: string, banner: string) {
  const c = db().company;
  doc.rect(0, 0, doc.page.width, 6).fill(GREEN);
  doc.fillColor(GREEN).font('Helvetica-Bold').fontSize(18).text(c.name, 48, 30);
  doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(`${c.address}\n${c.phone} · ${c.email}\nGSTIN (sample): ${c.gstin}`, 48, 54);
  doc.fillColor(SLATE).font('Helvetica-Bold').fontSize(16).text(title, 300, 30, { width: 247, align: 'right' });
  doc.save().roundedRect(347, 56, 200, 20, 4).fill('#fef3c7').restore();
  doc.fillColor('#92400e').font('Helvetica-Bold').fontSize(8).text(banner, 347, 62, { width: 200, align: 'center' });
  doc.moveTo(48, 110).lineTo(547, 110).strokeColor('#e2e8f0').stroke();
  doc.y = 122;
}

function kv(doc: PDFKit.PDFDocument, x: number, y: number, rows: [string, string][], width = 240) {
  let yy = y;
  for (const [k, v] of rows) {
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(k.toUpperCase(), x, yy, { width });
    doc.fillColor(SLATE).font('Helvetica').fontSize(10).text(v || '—', x, yy + 10, { width });
    yy = doc.y + 6;
  }
  return yy;
}

function itemsTable(doc: PDFKit.PDFDocument, items: { description: string; quantity: number; unitPricePaise: number; lineTotalPaise: number }[], startY: number) {
  const cols = [48, 330, 380, 465];
  let y = startY;
  doc.rect(48, y, 499, 20).fill('#f1f5f9');
  doc.fillColor(SLATE).font('Helvetica-Bold').fontSize(9);
  doc.text('Description', cols[0] + 6, y + 6);
  doc.text('Qty', cols[1], y + 6, { width: 40, align: 'right' });
  doc.text('Unit price', cols[2], y + 6, { width: 80, align: 'right' });
  doc.text('Amount', cols[3], y + 6, { width: 76, align: 'right' });
  y += 24;
  doc.font('Helvetica').fontSize(9);
  for (const it of items) {
    doc.fillColor(SLATE).text(it.description, cols[0] + 6, y, { width: 270 });
    const h = Math.max(doc.y - y, 12);
    doc.text(String(it.quantity), cols[1], y, { width: 40, align: 'right' });
    doc.text(rs(it.unitPricePaise), cols[2], y, { width: 80, align: 'right' });
    doc.text(rs(it.lineTotalPaise), cols[3], y, { width: 76, align: 'right' });
    y += h + 6;
    doc.moveTo(48, y - 3).lineTo(547, y - 3).strokeColor('#f1f5f9').stroke();
  }
  return y;
}

function totals(doc: PDFKit.PDFDocument, y: number, t: { subtotalPaise: number; discountPaise: number; taxablePaise: number; taxBps: number; taxPaise: number; totalPaise: number }, discountLabel: string) {
  const rows: [string, string, boolean?][] = [
    ['Subtotal', rs(t.subtotalPaise)],
    [discountLabel, `- ${rs(t.discountPaise)}`],
    ['Taxable value', rs(t.taxablePaise)],
    [`Tax @ ${t.taxBps / 100}% (illustrative)`, rs(t.taxPaise)],
    ['Total', rs(t.totalPaise), true],
  ];
  let yy = y + 6;
  for (const [k, v, bold] of rows) {
    if (bold) {
      doc.rect(330, yy - 4, 217, 22).fill('#f0fdf4');
      doc.fillColor(GREEN).font('Helvetica-Bold').fontSize(11);
    } else doc.fillColor(SLATE).font('Helvetica').fontSize(9);
    doc.text(k, 336, yy, { width: 120 });
    doc.text(v, 445, yy, { width: 96, align: 'right' });
    yy += bold ? 24 : 16;
  }
  return yy;
}

function footer(doc: PDFKit.PDFDocument, text: string) {
  doc.fillColor(MUTED).font('Helvetica-Oblique').fontSize(7.5).text(text, 48, 770, { width: 499, align: 'center' });
}

export function quotationPdf(q: Quotation): Promise<Buffer> {
  const d = db();
  const lead = d.leads.find((l) => l.id === q.leadId)!;
  return render((doc) => {
    header(doc, 'Quotation', 'SAMPLE DATA · DEMO QUOTATION');
    kv(doc, 48, 122, [
      ['Customer', q.customerName],
      ['Site address', q.address || `${lead.city}`],
      ['Contact', [lead.phone, lead.email].filter(Boolean).join(' · ')],
    ]);
    kv(doc, 330, 122, [
      ['Quotation no.', `${q.quoteNo} (version ${q.version})`],
      ['Date', istDate(q.sentAt ?? q.createdAt)],
      ['Valid until', q.validUntil],
      ['System capacity', `${q.capacityKw} kW on-grid rooftop`],
    ]);
    let y = itemsTable(doc, q.items, 250);
    y = totals(doc, y, q, `Discount (${q.discountBps / 100}%)`);
    doc.fillColor(SLATE).font('Helvetica-Bold').fontSize(9).text('Terms', 48, y + 10);
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(q.terms || '—', 48, doc.y + 2, { width: 499 });
    if (q.estInstallDate) doc.text(`Estimated installation: ${q.estInstallDate}`, { width: 499 });
    if (q.notes) doc.text(`Notes: ${q.notes}`, { width: 499 });
    footer(doc, 'Illustrative pricing for demonstration only. No engineering, generation or savings guarantee is implied. Generated by Solar CRM POC.');
  });
}

export async function invoicePdf(inv: Invoice): Promise<Buffer> {
  // Issued invoices are immutable: render once and serve the stored file thereafter.
  const stored = inv.status === 'ISSUED' && inv.invoiceNo ? path.join(config.pdfDir, `${inv.invoiceNo}.pdf`) : null;
  if (stored && fs.existsSync(stored)) return fs.readFileSync(stored);
  const d = db();
  const order = d.orders.find((o) => o.id === inv.orderId)!;
  const cust = d.customers.find((c) => c.id === inv.customerId)!;
  const buf = await render((doc) => {
    header(doc, inv.status === 'DRAFT' ? 'Invoice (draft)' : inv.status === 'VOID' ? 'Invoice (VOID)' : 'Invoice', 'SAMPLE / NOT A TAX INVOICE');
    kv(doc, 48, 122, [
      ['Billed to', `${cust.name} (${cust.customerNo})`],
      ['Address', [cust.address, cust.city, cust.postalCode].filter(Boolean).join(', ')],
      ['Contact', [cust.phone, cust.email].filter(Boolean).join(' · ')],
    ]);
    kv(doc, 330, 122, [
      ['Invoice no.', inv.invoiceNo ?? 'Not issued'],
      ['Invoice date', inv.issuedAt ? istDate(inv.issuedAt) : '—'],
      ['Order', `${order.orderNo} · quote ${order.quoteSnapshot.quoteNo} v${order.quoteSnapshot.version}`],
      ['Payment due', inv.dueDate ?? '—'],
    ]);
    let y = itemsTable(doc, inv.items, 250);
    y = totals(doc, y, inv, 'Discount');
    doc.fillColor(SLATE).font('Helvetica-Bold').fontSize(9).text('Payment terms', 48, y + 10);
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(`Payable within ${d.settings.invoice.paymentTermsDays} days by bank transfer, UPI, cheque or cash. Quote the invoice number as reference.`, 48, doc.y + 2, { width: 499 });
    if (inv.status === 'VOID') doc.fillColor('#b91c1c').font('Helvetica-Bold').fontSize(10).text(`VOIDED: ${inv.voidReason}`, 48, doc.y + 8);
    footer(doc, 'SAMPLE / NOT A TAX INVOICE — demo document with fictional data. Production GST rules and numbering require accountant validation.');
  });
  if (stored) {
    fs.mkdirSync(config.pdfDir, { recursive: true });
    fs.writeFileSync(stored, buf);
  }
  return buf;
}

export function receiptPdf(p: Payment): Promise<Buffer> {
  const d = db();
  const inv = d.invoices.find((i) => i.id === p.invoiceId)!;
  const cust = d.customers.find((c) => c.id === inv.customerId)!;
  return render((doc) => {
    header(doc, 'Payment receipt', 'SAMPLE DATA · NOT A TAX DOCUMENT');
    kv(doc, 48, 122, [
      ['Received from', `${cust.name} (${cust.customerNo})`],
      ['Against invoice', inv.invoiceNo ?? '—'],
      ['Method / reference', `${p.method}${p.reference ? ` · ${p.reference}` : ''}`],
    ]);
    kv(doc, 330, 122, [
      ['Receipt no.', p.paymentNo],
      ['Payment date', p.paidOn],
      ['Status', p.status],
    ]);
    doc.rect(48, 250, 499, 50).fill('#f0fdf4');
    doc.fillColor(GREEN).font('Helvetica-Bold').fontSize(20).text(rs(p.amountPaise), 48, 265, { width: 499, align: 'center' });
    footer(doc, 'Demo receipt generated by Solar CRM POC. Fictional data.');
  });
}
