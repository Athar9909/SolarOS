import { computeQuoteTotals, DOC_CATEGORY_LABELS, formatINR, type QuoteItemKind } from '@solar/shared';
import { db, tx } from '../db/store.js';
import type { DB, Lead, Order, Quotation } from '../db/types.js';
import { badRequest, conflict, illegal, notFound } from '../lib/errors.js';
import { addDays, istDate, nowIso } from '../lib/time.js';
import { nextNumber, stamp, touch, uid } from '../lib/util.js';
import { addActivity, audit, escalationRecipients, managersOf, notify, outbox, requireLeadAccess, usersWithRole, type Ctx } from './core.js';
import { createInvoiceDraft, issueInvoiceInTx } from './finance.js';
import { setStage } from './leads.js';

export interface QuoteItemInput {
  kind: QuoteItemKind;
  description: string;
  quantity: number;
  unitPricePaise: number;
}
export interface QuoteInput {
  leadId: string;
  capacityKw: number;
  address?: string;
  items: QuoteItemInput[];
  discountBps?: number;
  taxBps?: number;
  validUntil?: string;
  notes?: string;
  terms?: string;
  estInstallDate?: string | null;
}

export const QUOTABLE_STAGES = ['QUALIFIED', 'SURVEY', 'QUOTATION_SENT', 'NEGOTIATION'];

export function leadForQuotation(ctx: Ctx, leadId: string): Lead {
  const d = db();
  const lead = d.leads.find((l) => l.id === leadId);
  if (!lead) throw notFound('Lead');
  requireLeadAccess(ctx, lead, 'quotations', 'create');
  if (!QUOTABLE_STAGES.includes(lead.stage)) throw illegal('Quotations can be prepared once the lead is qualified');
  if (d.quotations.some((q) => q.leadId === lead.id && q.status === 'ACCEPTED')) throw conflict('This lead already has an accepted quotation');
  return lead;
}

export function priceQuote(d: DB, items: QuoteItemInput[], discountBps: number, taxBps: number) {
  if (!items.length) throw badRequest('Add at least one line item', { items: 'Required' });
  for (const [i, it] of items.entries()) {
    if (!(it.quantity > 0)) throw badRequest(`Line ${i + 1}: quantity must be positive`, { [`items.${i}.quantity`]: 'Must be > 0' });
    if (!(it.unitPricePaise >= 0) || !Number.isInteger(it.unitPricePaise)) throw badRequest(`Line ${i + 1}: invalid unit price`, { [`items.${i}.unitPricePaise`]: 'Invalid' });
  }
  if (discountBps < 0 || discountBps > 10000) throw badRequest('Discount must be between 0% and 100%', { discountBps: 'Invalid' });
  if (taxBps < 0 || taxBps > 5000) throw badRequest('Tax rate must be between 0% and 50%', { taxBps: 'Invalid' });
  const totals = computeQuoteTotals(items, discountBps, taxBps);
  const requiresApproval = discountBps > d.settings.quotation.discountApprovalThresholdBps;
  return { ...totals, requiresApproval, thresholdBps: d.settings.quotation.discountApprovalThresholdBps };
}

function applyPricing(d: DB, q: Quotation, input: { items: QuoteItemInput[]; discountBps: number; taxBps: number }) {
  const p = priceQuote(d, input.items, input.discountBps, input.taxBps);
  q.items = input.items.map((it, i) => ({ id: uid(), kind: it.kind, description: it.description.trim(), quantity: it.quantity, unitPricePaise: it.unitPricePaise, lineTotalPaise: p.lines[i] }));
  q.discountBps = input.discountBps;
  q.taxBps = input.taxBps;
  q.subtotalPaise = p.subtotalPaise;
  q.discountPaise = p.discountPaise;
  q.taxablePaise = p.taxablePaise;
  q.taxPaise = p.taxPaise;
  q.totalPaise = p.totalPaise;
  q.requiresApproval = p.requiresApproval;
}

export function createQuote(ctx: Ctx, input: QuoteInput) {
  return tx((d) => {
    const lead = leadForQuotation(ctx, input.leadId);
    const s = d.settings.quotation;
    const q: Quotation = stamp({
      quoteNo: nextNumber(d, 'quote', 'SQ', 4, true),
      leadId: lead.id,
      version: 1,
      previousVersionId: null,
      supersededById: null,
      status: 'DRAFT' as const,
      customerName: lead.fullName,
      address: input.address || lead.address,
      capacityKw: input.capacityKw,
      items: [],
      discountBps: 0,
      taxBps: 0,
      subtotalPaise: 0,
      discountPaise: 0,
      taxablePaise: 0,
      taxPaise: 0,
      totalPaise: 0,
      validUntil: input.validUntil || addDays(istDate(), s.validityDays),
      notes: input.notes ?? '',
      terms: input.terms ?? s.defaultTerms,
      estInstallDate: input.estInstallDate ?? null,
      requiresApproval: false,
      submittedAt: null,
      approvedById: null,
      approvedAt: null,
      approvalNote: null,
      sentAt: null,
      acceptedAt: null,
      acceptedById: null,
      acceptanceEvidence: null,
      rejectedAt: null,
      rejectionReason: null,
      createdById: ctx.user.id,
    });
    applyPricing(d, q, { items: input.items, discountBps: input.discountBps ?? 0, taxBps: input.taxBps ?? s.defaultTaxBps });
    d.quotations.push(q);
    addActivity(d, { leadId: lead.id, actorId: ctx.user.id, type: 'QUOTATION', title: `Quotation ${q.quoteNo} v1 drafted`, notes: `${q.capacityKw} kW · ${formatINR(q.totalPaise)}` });
    audit(d, ctx, 'quotation.create', 'Quotation', q.id, null, { totalPaise: q.totalPaise, discountBps: q.discountBps });
    return q;
  });
}

export function updateQuote(ctx: Ctx, id: string, input: Partial<QuoteInput>) {
  return tx((d) => {
    const q = d.quotations.find((x) => x.id === id);
    if (!q) throw notFound('Quotation');
    const lead = d.leads.find((l) => l.id === q.leadId)!;
    requireLeadAccess(ctx, lead, 'quotations', 'create');
    if (q.status !== 'DRAFT') throw illegal('Only draft quotations can be edited. Use "Revise" to create a new version.');
    if (input.capacityKw !== undefined) q.capacityKw = input.capacityKw;
    if (input.address !== undefined) q.address = input.address;
    if (input.validUntil) q.validUntil = input.validUntil;
    if (input.notes !== undefined) q.notes = input.notes;
    if (input.terms !== undefined) q.terms = input.terms;
    if (input.estInstallDate !== undefined) q.estInstallDate = input.estInstallDate;
    applyPricing(d, q, {
      items: input.items ?? q.items,
      discountBps: input.discountBps ?? q.discountBps,
      taxBps: input.taxBps ?? q.taxBps,
    });
    q.approvedAt = null;
    q.approvedById = null;
    touch(q);
    return q;
  });
}

export type QuoteAction = 'submit' | 'approve' | 'reject_approval' | 'send' | 'accept' | 'reject' | 'revise';

export function quoteAction(ctx: Ctx, id: string, action: QuoteAction, body: { note?: string; evidence?: string }) {
  return tx((d) => {
    const q = d.quotations.find((x) => x.id === id);
    if (!q) throw notFound('Quotation');
    const lead = d.leads.find((l) => l.id === q.leadId)!;
    const today = istDate();
    const expired = q.validUntil < today;
    const act = (title: string, notes = '') => addActivity(d, { leadId: lead.id, actorId: ctx.user.id, type: 'QUOTATION', title: `${q.quoteNo} v${q.version}: ${title}`, notes });

    switch (action) {
      case 'submit': {
        requireLeadAccess(ctx, lead, 'quotations', 'create');
        if (q.status !== 'DRAFT') throw illegal('Only drafts can be submitted');
        q.submittedAt = nowIso();
        if (q.requiresApproval) {
          q.status = 'PENDING_APPROVAL';
          act('submitted for manager approval', `Discount ${q.discountBps / 100}% exceeds the ${d.settings.quotation.discountApprovalThresholdBps / 100}% threshold`);
          for (const m of managersOf(d, lead.ownerId))
            notify(d, m, { type: 'QUOTE_APPROVAL', title: `Discount approval needed: ${q.quoteNo}`, body: `${lead.fullName} · ${q.discountBps / 100}% discount · ${formatINR(q.totalPaise)}`, link: `/quotations/${q.id}` });
        } else {
          q.status = 'APPROVED';
          q.approvedAt = nowIso();
          act('finalised (within discount policy — no approval needed)');
        }
        break;
      }
      case 'approve':
      case 'reject_approval': {
        requireLeadAccess(ctx, lead, 'quotations', 'approve');
        if (q.status !== 'PENDING_APPROVAL') throw illegal('Quotation is not awaiting approval');
        if (action === 'approve') {
          q.status = 'APPROVED';
          q.approvedById = ctx.user.id;
          q.approvedAt = nowIso();
          q.approvalNote = body.note ?? null;
          act('discount approved by manager', body.note);
        } else {
          if (!body.note?.trim()) throw badRequest('A reason is required', { note: 'Required' });
          q.status = 'DRAFT';
          q.approvalNote = body.note;
          act('approval declined — returned to draft', body.note);
        }
        notify(d, q.createdById, { type: 'QUOTE_APPROVAL_RESULT', title: `${q.quoteNo} ${action === 'approve' ? 'approved' : 'returned to draft'}`, body: body.note ?? '', link: `/quotations/${q.id}` });
        break;
      }
      case 'send': {
        requireLeadAccess(ctx, lead, 'quotations', 'send');
        if (q.status !== 'APPROVED') throw illegal(q.status === 'PENDING_APPROVAL' ? 'Manager approval is required before this quotation can be issued' : 'Only approved quotations can be sent');
        if (q.requiresApproval && !q.approvedById) throw illegal('Manager approval is required before this quotation can be issued');
        if (expired) throw illegal('Quotation validity has passed — revise it first');
        if (!['SURVEY', 'QUOTATION_SENT', 'NEGOTIATION'].includes(lead.stage)) throw illegal('Complete or waive the site survey before sending a quotation');
        for (const other of d.quotations)
          if (other.leadId === q.leadId && other.id !== q.id && other.status === 'SENT' && !other.supersededById) other.supersededById = q.id;
        q.status = 'SENT';
        q.sentAt = nowIso();
        act('sent to customer (simulated — no email/WhatsApp was delivered)', `Total ${formatINR(q.totalPaise)}`);
        outbox(d, 'quotation.sent.simulated', { quotationId: q.id });
        if (lead.stage !== 'QUOTATION_SENT') setStage(d, lead, 'QUOTATION_SENT', ctx, `${q.quoteNo} v${q.version} sent`);
        break;
      }
      case 'reject': {
        requireLeadAccess(ctx, lead, 'quotations', 'accept');
        if (q.status !== 'SENT') throw illegal('Only sent quotations can be rejected');
        if (!body.note?.trim()) throw badRequest('Capture the customer’s reason', { note: 'Required' });
        q.status = 'REJECTED';
        q.rejectedAt = nowIso();
        q.rejectionReason = body.note;
        act('rejected by customer', body.note);
        break;
      }
      case 'revise': {
        requireLeadAccess(ctx, lead, 'quotations', 'create');
        if (q.status === 'ACCEPTED') throw illegal('Accepted quotations cannot be revised');
        if (d.quotations.some((x) => x.previousVersionId === q.id)) throw conflict('A newer version already exists');
        const next: Quotation = {
          ...JSON.parse(JSON.stringify(q)),
          id: uid(),
          version: q.version + 1,
          previousVersionId: q.id,
          supersededById: null,
          status: 'DRAFT',
          validUntil: addDays(today, d.settings.quotation.validityDays),
          submittedAt: null, approvedById: null, approvedAt: null, approvalNote: null, sentAt: null,
          acceptedAt: null, acceptedById: null, acceptanceEvidence: null, rejectedAt: null, rejectionReason: null,
          createdById: ctx.user.id, createdAt: nowIso(), updatedAt: nowIso(),
        };
        if (q.status === 'SENT') q.supersededById = next.id;
        d.quotations.push(next);
        act(`revised — version ${next.version} drafted`);
        audit(d, ctx, 'quotation.revise', 'Quotation', next.id, { version: q.version }, { version: next.version });
        return { quotation: next, order: null };
      }
      case 'accept': {
        requireLeadAccess(ctx, lead, 'quotations', 'accept');
        if (q.status === 'ACCEPTED') {
          const existing = d.orders.find((o) => o.leadId === lead.id)!;
          return { quotation: q, order: existing, alreadyConverted: true };
        }
        const order = convertInTx(d, ctx, lead, q, body.evidence ?? '');
        return { quotation: q, order };
      }
      default:
        throw badRequest('Unknown action');
    }
    touch(q);
    audit(d, ctx, `quotation.${action}`, 'Quotation', q.id, null, { status: q.status }, body.note ?? '');
    return { quotation: q, order: null };
  });
}

/** Which conversion pre-conditions are still unmet (shown in UI before "Accept"). */
export function conversionBlockers(d: DB, lead: Lead, q: Quotation): string[] {
  const blockers: string[] = [];
  if (q.status !== 'SENT') blockers.push('Quotation must be in SENT status');
  if (q.supersededById) blockers.push('A newer version of this quotation exists');
  if (q.validUntil < istDate()) blockers.push('Quotation validity has expired');
  if (q.requiresApproval && !q.approvedById) blockers.push('Discount approval missing');
  for (const cat of d.settings.documents.requiredForOrder) {
    if (!d.documents.some((doc) => doc.leadId === lead.id && doc.category === cat && doc.status === 'APPROVED'))
      blockers.push(`${DOC_CATEGORY_LABELS[cat]} must be uploaded and approved`);
  }
  return blockers;
}

/**
 * Atomic conversion: accept quote -> create/link customer -> order with immutable quote snapshot
 * -> lead WON -> invoice draft (or issue). Idempotent: one order per lead.
 */
export function convertInTx(d: DB, ctx: Ctx, lead: Lead, q: Quotation, evidence: string): Order {
  const existing = d.orders.find((o) => o.leadId === lead.id);
  if (existing) return existing;
  const blockers = conversionBlockers(d, lead, q);
  if (blockers.length) throw illegal(`Cannot accept yet: ${blockers.join('; ')}.`, 'CONVERSION_BLOCKED');
  if (!evidence.trim()) throw badRequest('Record the customer confirmation evidence (e.g. signed copy received, email reference)', { evidence: 'Required' });
  const now = nowIso();

  let customer = d.customers.find((c) => c.id === lead.customerId) ?? d.customers.find((c) => (lead.phone && c.phone === lead.phone) || (lead.email && c.email === lead.email));
  if (!customer) {
    customer = stamp({ customerNo: nextNumber(d, 'customer', 'CU', 4), name: lead.fullName, phone: lead.phone, email: lead.email, address: q.address || lead.address, city: lead.city, postalCode: lead.postalCode });
    d.customers.push(customer);
  }
  q.status = 'ACCEPTED';
  q.acceptedAt = now;
  q.acceptedById = ctx.user.id;
  q.acceptanceEvidence = evidence;
  touch(q);
  const order: Order = stamp({
    orderNo: nextNumber(d, 'order', 'SO', 4, true),
    customerId: customer.id,
    leadId: lead.id,
    quoteId: q.id,
    quoteSnapshot: JSON.parse(JSON.stringify(q)) as Quotation,
    totalPaise: q.totalPaise,
    salesOwnerId: lead.ownerId,
    convertedAt: now,
    status: 'OPEN' as const,
    projectStatus: 'NOT_SCHEDULED' as const,
    installerId: null,
    scheduledDate: null,
    startedAt: null,
    installedAt: null,
    handoverAt: null,
    checklist: { equipment: false, photos: false, testing: false, acknowledgement: false },
    installationNotes: '',
    closedAt: null,
    cancelledAt: null,
    cancelReason: null,
    netMeteringRef: '',
    subsidyRef: '',
  });
  d.orders.push(order);
  for (const doc of d.documents) if (doc.leadId === lead.id && !doc.orderId) doc.orderId = order.id;
  lead.customerId = customer.id;
  lead.wonAt = now;
  setStage(d, lead, 'WON', ctx, `${q.quoteNo} v${q.version} accepted → order ${order.orderNo}`);
  addActivity(d, { leadId: lead.id, orderId: order.id, actorId: ctx.user.id, type: 'ORDER', title: `Order ${order.orderNo} created · ${formatINR(order.totalPaise)}`, notes: `Customer ${customer.customerNo}. Evidence: ${evidence}` });
  const inv = createInvoiceDraft(d, order);
  if (d.settings.invoice.autoIssueOnConversion) issueInvoiceInTx(d, ctx, order, inv);
  for (const u of usersWithRole(d, 'FINANCE'))
    notify(d, u.id, { type: 'ORDER_CREATED', title: `New order ${order.orderNo} — invoice ${inv.status === 'ISSUED' ? 'issued' : 'ready to issue'}`, body: `${lead.fullName} · ${formatINR(order.totalPaise)}`, link: `/orders/${order.id}` });
  for (const m of escalationRecipients(d))
    notify(d, m, { type: 'ORDER_CREATED', title: `Deal won: ${lead.fullName}`, body: `${order.orderNo} · ${formatINR(order.totalPaise)} — schedule installation`, link: `/orders/${order.id}` });
  outbox(d, 'order.created', { orderId: order.id });
  audit(d, ctx, 'lead.convert', 'Order', order.id, null, { orderNo: order.orderNo, quoteId: q.id, totalPaise: order.totalPaise, customerId: customer.id });
  return order;
}

export function quoteDetail(ctx: Ctx, id: string) {
  const d = db();
  const q = d.quotations.find((x) => x.id === id);
  if (!q) throw notFound('Quotation');
  const lead = d.leads.find((l) => l.id === q.leadId)!;
  requireLeadAccess(ctx, lead, 'quotations', 'read');
  const versions = d.quotations.filter((x) => x.quoteNo === q.quoteNo).map((x) => ({ id: x.id, version: x.version, status: x.status, totalPaise: x.totalPaise, createdAt: x.createdAt }));
  return {
    ...q,
    expired: q.validUntil < istDate(),
    lead: { id: lead.id, leadNo: lead.leadNo, fullName: lead.fullName, stage: lead.stage, ownerId: lead.ownerId, phone: lead.phone, email: lead.email, city: lead.city },
    createdByName: d.users.find((u) => u.id === q.createdById)?.name,
    approvedByName: d.users.find((u) => u.id === q.approvedById)?.name ?? null,
    versions,
    conversionBlockers: q.status === 'SENT' ? conversionBlockers(d, lead, q) : [],
    orderId: d.orders.find((o) => o.quoteId === q.id)?.id ?? null,
    thresholdBps: d.settings.quotation.discountApprovalThresholdBps,
  };
}

/** Delete a draft quotation. Anything submitted, sent or decided stays for the audit trail. */
export function deleteDraftQuote(ctx: Ctx, id: string) {
  return tx((d) => {
    const q = d.quotations.find((x) => x.id === id);
    if (!q) throw notFound('Quotation');
    const lead = d.leads.find((l) => l.id === q.leadId)!;
    requireLeadAccess(ctx, lead, 'quotations', 'create');
    if (q.status !== 'DRAFT') throw illegal('Only draft quotations can be deleted. Sent or decided quotations are kept for the record.');
    d.quotations = d.quotations.filter((x) => x.id !== id);
    for (const other of d.quotations) if (other.supersededById === id) other.supersededById = null;
    addActivity(d, { leadId: q.leadId, orderId: null, actorId: ctx.user.id, type: 'QUOTATION', title: `${q.quoteNo} v${q.version} draft deleted` });
    audit(d, ctx, 'quotation.delete', 'Quotation', id, { quoteNo: q.quoteNo, version: q.version, status: q.status, totalPaise: q.totalPaise }, null);
    return { deleted: `${q.quoteNo} v${q.version}` };
  });
}
