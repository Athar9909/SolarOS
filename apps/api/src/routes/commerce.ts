import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { PAYMENT_METHODS, PROJECT_STATUSES, QUOTE_ITEM_KINDS, SOURCE_LABELS } from '@solar/shared';
import { db } from '../db/store.js';
import { ctxOf } from '../lib/auth.js';
import { notFound } from '../lib/errors.js';
import { istDate } from '../lib/time.js';
import { paginate, toCsv } from '../lib/util.js';
import { authorize, leadFilter, leadInScope, requireLeadAccess, scopeOf, userName } from '../services/core.js';
import { documentForDownload, reviewDocument, uploadDocument } from '../services/documents.js';
import {
  activeInvoice,
  cancelOrder,
  closureBlockers,
  confirmPayment,
  deleteDraftInvoice,
  invoiceView,
  issueInvoice,
  orderView,
  ordersVisible,
  paymentView,
  recordPayment,
  rejectPayment,
  reversePayment,
  updateInstallation,
  voidInvoice,
} from '../services/finance.js';
import { invoicePdf, quotationPdf, receiptPdf } from '../services/pdf.js';
import { createQuote, deleteDraftQuote, priceQuote, QUOTABLE_STAGES, quoteAction, quoteDetail, updateQuote } from '../services/quotes.js';
import { aiDraftInput, generateQuoteDraft, quoteAiAvailable } from '../services/quoteAssistant.js';
import { employeeMetrics, financeReport, overview, parseRange } from '../services/reports.js';
import { param, parse, qnum, qs } from './helpers.js';

export const commerceRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } });

// ---------------- Documents ----------------

commerceRouter.post('/documents', upload.single('file'), (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ leadId: z.string(), category: z.string(), documentId: z.string().optional(), orderId: z.string().optional() }).parse(req.body);
  res.status(201).json(uploadDocument(ctx, body, req.file));
});

commerceRouter.get('/documents/:id/download', (req, res) => {
  const ctx = ctxOf(req);
  const v = qs(req, 'version');
  const f = documentForDownload(ctx, param(req, 'id'), v ? Number(v) : undefined);
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `${qs(req, 'inline') ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.name)}"`);
  res.sendFile(f.path);
});

commerceRouter.post('/documents/:id/review', (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ decision: z.enum(['APPROVED', 'REJECTED']), note: z.string().max(500).default('') }).parse(req.body);
  res.json(reviewDocument(ctx, param(req, 'id'), body.decision, body.note));
});

commerceRouter.get('/documents/pending-review', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'documents', 'review');
  const d = db();
  const inScope = leadFilter(ctx, 'documents', 'review');
  res.json({
    items: d.documents
      .filter((x) => x.status === 'PENDING_REVIEW')
      .filter((x) => inScope(d.leads.find((l) => l.id === x.leadId)!))
      .map((x) => ({ ...x, lead: { id: x.leadId, fullName: d.leads.find((l) => l.id === x.leadId)?.fullName } })),
  });
});

// ---------------- Quotations ----------------

const itemSchema = z.object({ kind: z.enum(QUOTE_ITEM_KINDS), description: z.string().trim().min(1).max(160), quantity: z.number().positive().max(10000), unitPricePaise: z.number().int().min(0).max(1e10) });
const quoteSchema = z.object({
  leadId: z.string(),
  capacityKw: z.number().positive().max(1000),
  address: z.string().max(300).optional(),
  items: z.array(itemSchema).min(1).max(40),
  discountBps: z.number().int().min(0).max(10000).optional(),
  taxBps: z.number().int().min(0).max(5000).optional(),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().max(1000).optional(),
  terms: z.string().max(3000).optional(),
  estInstallDate: z.string().nullable().optional(),
});

commerceRouter.get('/quotations', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'quotations', 'read');
  const d = db();
  const inScope = leadFilter(ctx, 'quotations', 'read');
  const status = qs(req, 'status');
  let rows = d.quotations.filter((q) => inScope(d.leads.find((l) => l.id === q.leadId)!));
  if (status) rows = rows.filter((q) => q.status === status);
  if (qs(req, 'latest') !== 'false') rows = rows.filter((q) => !d.quotations.some((x) => x.previousVersionId === q.id));
  rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const page = paginate(rows, qnum(req, 'page', 1), qnum(req, 'pageSize', 25));
  res.json({
    ...page,
    pendingApproval: rows.filter((q) => q.status === 'PENDING_APPROVAL').length,
    items: page.items.map((q) => {
      const l = d.leads.find((x) => x.id === q.leadId)!;
      return { ...q, leadNo: l.leadNo, ownerName: userName(d, l.ownerId), expired: q.validUntil < istDate() };
    }),
  });
});

commerceRouter.post('/quotations/calculate', (req, res) => {
  ctxOf(req);
  const body = z.object({ items: z.array(itemSchema).min(1), discountBps: z.number().int().min(0).max(10000).default(0), taxBps: z.number().int().min(0).max(5000).default(0) }).parse(req.body);
  res.json(priceQuote(db(), body.items, body.discountBps, body.taxBps));
});

commerceRouter.get('/quotations/catalog', (req, res) => {
  ctxOf(req);
  const s = db().settings;
  res.json({ pricing: s.pricing, packages: s.packages, defaults: s.quotation, aiAvailable: quoteAiAvailable() });
});

commerceRouter.get('/quotations/eligible-leads', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'quotations', 'create');
  const d = db();
  const inScope = leadFilter(ctx, 'quotations', 'create');
  const accepted = new Set(d.quotations.filter((q) => q.status === 'ACCEPTED').map((q) => q.leadId));
  const search = (qs(req, 'q') ?? '').toLowerCase().slice(0, 120);
  const leads = d.leads.filter((lead) => QUOTABLE_STAGES.includes(lead.stage) && !accepted.has(lead.id) && inScope(lead))
    .filter((lead) => !search || `${lead.fullName} ${lead.leadNo} ${lead.city}`.toLowerCase().includes(search))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ total: leads.length, items: leads.slice(0, 100).map((lead) => ({ id: lead.id, leadNo: lead.leadNo, fullName: lead.fullName, city: lead.city, capacityKw: lead.requirementKw ?? lead.systemInterestKw })) });
});

commerceRouter.post('/quotations/ai-draft', async (req, res) => {
  res.json(await generateQuoteDraft(ctxOf(req), aiDraftInput.parse(req.body)));
});

commerceRouter.post('/quotations', (req, res) => {
  res.status(201).json(createQuote(ctxOf(req), parse(quoteSchema, req.body)));
});

commerceRouter.get('/quotations/:id', (req, res) => {
  res.json(quoteDetail(ctxOf(req), param(req, 'id')));
});

commerceRouter.patch('/quotations/:id', (req, res) => {
  res.json(updateQuote(ctxOf(req), param(req, 'id'), parse(quoteSchema.partial(), req.body)));
});

commerceRouter.delete('/quotations/:id', (req, res) => {
  res.json(deleteDraftQuote(ctxOf(req), param(req, 'id')));
});

commerceRouter.post('/quotations/:id/actions', (req, res) => {
  const body = z.object({ action: z.enum(['submit', 'approve', 'reject_approval', 'send', 'accept', 'reject', 'revise']), note: z.string().max(1000).optional(), evidence: z.string().max(500).optional() }).parse(req.body);
  res.json(quoteAction(ctxOf(req), param(req, 'id'), body.action, body));
});

commerceRouter.get('/quotations/:id/pdf', async (req, res) => {
  const ctx = ctxOf(req);
  const d = db();
  const q = d.quotations.find((x) => x.id === param(req, 'id'));
  if (!q) throw notFound('Quotation');
  requireLeadAccess(ctx, d.leads.find((l) => l.id === q.leadId)!, 'quotations', 'read');
  const buf = await quotationPdf(q);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${q.quoteNo}-v${q.version}.pdf"`);
  res.send(buf);
});

// ---------------- Orders / installation ----------------

commerceRouter.get('/orders', (req, res) => {
  const ctx = ctxOf(req);
  const d = db();
  let rows = ordersVisible(ctx);
  const status = qs(req, 'status');
  const project = qs(req, 'projectStatus');
  if (status) rows = rows.filter((o) => o.status === status);
  if (project) rows = rows.filter((o) => o.projectStatus === project);
  if (qs(req, 'mine') === 'true') rows = rows.filter((o) => o.installerId === ctx.user.id || o.salesOwnerId === ctx.user.id);
  if (qs(req, 'backlog') === '1') rows = rows.filter((o) => o.status === 'OPEN' && o.projectStatus !== 'HANDOVER_COMPLETE');
  rows.sort((a, b) => b.convertedAt.localeCompare(a.convertedAt));
  res.json({ items: rows.map((o) => orderView(d, o)), projectStatuses: PROJECT_STATUSES });
});

commerceRouter.get('/orders/:id', (req, res) => {
  const ctx = ctxOf(req);
  const d = db();
  const o = d.orders.find((x) => x.id === param(req, 'id'));
  if (!o) throw notFound('Order');
  const lead = d.leads.find((l) => l.id === o.leadId)!;
  requireLeadAccess(ctx, lead, 'orders', 'read');
  const invScope = scopeOf(ctx.role, 'invoices', 'read');
  const canInv = invScope !== 'none' && leadInScope(d, ctx, lead, invScope);
  const invoices = canInv ? d.invoices.filter((i) => i.orderId === o.id).map((i) => invoiceView(d, i)) : [];
  res.json({
    order: { ...orderView(d, o), quoteSnapshot: o.quoteSnapshot },
    lead: { id: lead.id, leadNo: lead.leadNo, fullName: lead.fullName, phone: lead.phone, email: lead.email, city: lead.city, address: lead.address, stage: lead.stage, source: SOURCE_LABELS[lead.source] },
    invoices,
    payments: canInv ? d.payments.filter((p) => invoices.some((i) => i.id === p.invoiceId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((p) => paymentView(d, p)) : [],
    warranty: d.warranties.find((w) => w.orderId === o.id) ?? null,
    blockers: closureBlockers(d, o),
    permissions: {
      update: leadInScope(d, ctx, lead, scopeOf(ctx.role, 'orders', 'update')),
      assignInstaller: ['all', 'team'].includes(scopeOf(ctx.role, 'orders', 'update')),
      cancel: leadInScope(d, ctx, lead, scopeOf(ctx.role, 'orders', 'cancel')),
      issueInvoice: leadInScope(d, ctx, lead, scopeOf(ctx.role, 'invoices', 'issue')),
      recordPayment: leadInScope(d, ctx, lead, scopeOf(ctx.role, 'payments', 'record')),
      upload: leadInScope(d, ctx, lead, scopeOf(ctx.role, 'documents', 'upload')),
    },
  });
});

commerceRouter.patch('/orders/:id/installation', (req, res) => {
  const ctx = ctxOf(req);
  const body = z
    .object({
      installerId: z.string().nullable().optional(),
      scheduledDate: z.string().nullable().optional(),
      projectStatus: z.enum(PROJECT_STATUSES).optional(),
      checklist: z.object({ equipment: z.boolean(), photos: z.boolean(), testing: z.boolean(), acknowledgement: z.boolean() }).partial().optional(),
      installationNotes: z.string().max(2000).optional(),
      netMeteringRef: z.string().max(60).optional(),
      subsidyRef: z.string().max(60).optional(),
    })
    .parse(req.body);
  res.json(orderView(db(), updateInstallation(ctx, param(req, 'id'), body)));
});

commerceRouter.post('/orders/:id/cancel', (req, res) => {
  const body = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
  res.json(orderView(db(), cancelOrder(ctxOf(req), param(req, 'id'), body.reason)));
});

commerceRouter.post('/orders/:id/invoice', (req, res) => {
  res.json(invoiceView(db(), issueInvoice(ctxOf(req), param(req, 'id'))));
});

// ---------------- Invoices / payments ----------------

commerceRouter.get('/invoices', (req, res) => {
  const ctx = ctxOf(req);
  const scope = authorize(ctx, 'invoices', 'read');
  const d = db();
  let rows = d.invoices.filter((i) => {
    const o = d.orders.find((x) => x.id === i.orderId)!;
    return leadInScope(d, ctx, d.leads.find((l) => l.id === o.leadId)!, scope);
  });
  const status = qs(req, 'status');
  if (status) rows = rows.filter((i) => i.status === status);
  let views = rows.map((i) => invoiceView(d, i));
  const settlementQ = qs(req, 'settlement');
  if (settlementQ) views = views.filter((v) => v.status === 'ISSUED' && v.settlement === settlementQ);
  if (qs(req, 'outstanding') === '1') views = views.filter((v) => v.status === 'ISSUED' && v.balancePaise > 0);
  views.sort((a, b) => (b.issuedAt ?? b.createdAt).localeCompare(a.issuedAt ?? a.createdAt));
  res.json({ items: views });
});

commerceRouter.get('/invoices/:id', (req, res) => {
  const ctx = ctxOf(req);
  const d = db();
  const inv = d.invoices.find((i) => i.id === param(req, 'id'));
  if (!inv) throw notFound('Invoice');
  const order = d.orders.find((o) => o.id === inv.orderId)!;
  const lead = d.leads.find((l) => l.id === order.leadId)!;
  requireLeadAccess(ctx, lead, 'invoices', 'read');
  const customer = d.customers.find((c) => c.id === inv.customerId);
  res.json({
    invoice: invoiceView(d, inv),
    customer,
    order: { id: order.id, orderNo: order.orderNo, projectStatus: order.projectStatus, status: order.status },
    payments: d.payments.filter((p) => p.invoiceId === inv.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((p) => paymentView(d, p)),
    permissions: {
      issue: leadInScope(d, ctx, lead, scopeOf(ctx.role, 'invoices', 'issue')),
      void: leadInScope(d, ctx, lead, scopeOf(ctx.role, 'invoices', 'void')),
      record: leadInScope(d, ctx, lead, scopeOf(ctx.role, 'payments', 'record')),
      confirm: leadInScope(d, ctx, lead, scopeOf(ctx.role, 'payments', 'confirm')),
      reverse: leadInScope(d, ctx, lead, scopeOf(ctx.role, 'payments', 'reverse')),
    },
    replacement: d.invoices.find((x) => x.replacesInvoiceId === inv.id)?.id ?? null,
    activeInvoiceId: activeInvoice(d, order.id)?.id ?? null,
  });
});

commerceRouter.get('/invoices/:id/pdf', async (req, res) => {
  const ctx = ctxOf(req);
  const d = db();
  const inv = d.invoices.find((i) => i.id === param(req, 'id'));
  if (!inv) throw notFound('Invoice');
  const order = d.orders.find((o) => o.id === inv.orderId)!;
  requireLeadAccess(ctx, d.leads.find((l) => l.id === order.leadId)!, 'invoices', 'read');
  const buf = await invoicePdf(inv);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${inv.invoiceNo ?? 'draft-invoice'}.pdf"`);
  res.send(buf);
});

commerceRouter.delete('/invoices/:id', (req, res) => {
  res.json(deleteDraftInvoice(ctxOf(req), param(req, 'id')));
});

commerceRouter.post('/invoices/:id/void', (req, res) => {
  const body = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
  const d = db();
  const r = voidInvoice(ctxOf(req), param(req, 'id'), body.reason);
  res.json({ voided: invoiceView(d, r.voided), replacement: invoiceView(d, r.replacement) });
});

commerceRouter.post('/invoices/:id/payments', (req, res) => {
  const ctx = ctxOf(req);
  const body = z
    .object({
      amountPaise: z.number().int(),
      method: z.enum(PAYMENT_METHODS),
      reference: z.string().max(80).optional(),
      paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      notes: z.string().max(500).optional(),
      idempotencyKey: z.string().min(8).max(100),
      proofDocumentId: z.string().nullable().optional(),
    })
    .parse({ ...req.body, idempotencyKey: req.body?.idempotencyKey ?? req.headers['idempotency-key'] });
  const r = recordPayment(ctx, param(req, 'id'), body);
  res.status(r.duplicate ? 200 : 201).json({ payment: paymentView(db(), r.payment), duplicate: r.duplicate });
});

commerceRouter.get('/payments', (req, res) => {
  const ctx = ctxOf(req);
  const scope = authorize(ctx, 'payments', 'read');
  const d = db();
  let rows = d.payments.filter((p) => {
    const inv = d.invoices.find((i) => i.id === p.invoiceId)!;
    const o = d.orders.find((x) => x.id === inv.orderId)!;
    return leadInScope(d, ctx, d.leads.find((l) => l.id === o.leadId)!, scope);
  });
  const status = qs(req, 'status');
  if (status) rows = rows.filter((p) => p.status === status);
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({
    items: rows.map((p) => paymentView(d, p)),
    canConfirm: scopeOf(ctx.role, 'payments', 'confirm') !== 'none',
    canReverse: scopeOf(ctx.role, 'payments', 'reverse') !== 'none',
  });
});

commerceRouter.post('/payments/:id/confirm', (req, res) => {
  res.json(paymentView(db(), confirmPayment(ctxOf(req), param(req, 'id'))));
});
commerceRouter.post('/payments/:id/reject', (req, res) => {
  const body = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
  res.json(paymentView(db(), rejectPayment(ctxOf(req), param(req, 'id'), body.reason)));
});
commerceRouter.post('/payments/:id/reverse', (req, res) => {
  const body = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
  res.json(paymentView(db(), reversePayment(ctxOf(req), param(req, 'id'), body.reason)));
});
commerceRouter.get('/payments/:id/receipt', async (req, res) => {
  const ctx = ctxOf(req);
  const d = db();
  const p = d.payments.find((x) => x.id === param(req, 'id'));
  if (!p) throw notFound('Payment');
  const inv = d.invoices.find((i) => i.id === p.invoiceId)!;
  const o = d.orders.find((x) => x.id === inv.orderId)!;
  requireLeadAccess(ctx, d.leads.find((l) => l.id === o.leadId)!, 'payments', 'read');
  const buf = await receiptPdf(p);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${p.paymentNo}.pdf"`);
  res.send(buf);
});

// ---------------- Reports ----------------

commerceRouter.get('/reports/overview', (req, res) => {
  res.json(overview(ctxOf(req), qs(req, 'from'), qs(req, 'to')));
});

commerceRouter.get('/reports/finance', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'payments', 'read');
  res.json(financeReport(ctx, qs(req, 'from'), qs(req, 'to')));
});

commerceRouter.get('/reports/export', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'reports', 'export');
  const type = qs(req, 'type') ?? 'summary';
  const { from, to } = parseRange(qs(req, 'from'), qs(req, 'to'));
  const d = db();
  let csv: string;
  if (type === 'sources') {
    const o = overview(ctx, from, to);
    csv = toCsv(['Source', 'New leads', 'Contacted', 'Qualified', 'Quoted', 'Won', 'Lost', 'Repeat touchpoints', 'Booked (INR)'], o.sources.map((s) => [s.label, s.leads, s.contacted, s.qualified, s.quoted, s.won, s.lost, s.repeatTouchpoints, s.bookedPaise / 100]));
  } else if (type === 'employees') {
    csv = toCsv(
      ['Employee', 'Code', 'Assigned in period', 'Active leads', 'Contacted', 'Won', 'Lost', 'Conversion %', 'Booked (INR)', 'Target (INR)', 'Attainment %', 'Overdue follow-ups'],
      employeeMetrics(ctx, d, from, to).map((e) => [e.name, e.employeeCode, e.assigned, e.activeLeads, e.contacted, e.won, e.lost, e.conversionPct, e.bookedPaise / 100, e.targetPaise / 100, e.attainmentPct, e.overdueFollowUps]),
    );
  } else if (type === 'finance') {
    authorize(ctx, 'payments', 'read');
    const f = financeReport(ctx, from, to);
    csv = toCsv(['Order', 'Customer', 'Converted on', 'Order status', 'Installation', 'Order total (INR)', 'Invoice', 'Invoice status', 'Paid (INR)', 'Balance (INR)'], f.orders.map((r) => [r.orderNo, r.customer, r.convertedOn, r.status, r.projectStatus, r.totalPaise / 100, r.invoiceNo, r.invoiceStatus, r.paidPaise / 100, r.balancePaise / 100]));
  } else {
    const o = overview(ctx, from, to);
    const k = o.kpis;
    csv = toCsv(
      ['Metric', 'Value', 'Definition'],
      [
        ['Period', `${from} to ${to} (Asia/Kolkata)`, ''],
        ['New leads', k.newLeads, 'Distinct leads created in period'],
        ['Won from cohort', k.won, 'Leads created in period that are now WON'],
        ['Cohort conversion %', k.conversionPct, 'WON / cohort leads'],
        ['Booked sales (INR)', k.bookedSalesPaise / 100, 'Accepted order totals by conversion date'],
        ['Invoiced (INR)', k.invoicedPaise / 100, 'Issued, non-void invoices by issue date'],
        ['Collections (INR)', k.collectionsPaise / 100, 'Confirmed payments net of reversals by effective date'],
        ['Outstanding (INR)', k.outstandingPaise / 100, `Unpaid balance of issued invoices as of ${to}`],
        ['Open leads', k.openLeads, 'Current'],
        ['Unassigned', k.unassigned, 'Current'],
        ['First-contact SLA overdue', k.slaOverdue, 'Current'],
        ['Overdue follow-ups', k.overdueFollowUps, 'Current'],
        ['Installation backlog', k.installationBacklog, 'Open orders not yet handed over'],
        ['Note', 'SAMPLE DATA', 'Figures are computed from persisted demo records'],
      ],
    );
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="report-${type}-${from}-to-${to}.csv"`);
  res.send('﻿' + csv);
});

