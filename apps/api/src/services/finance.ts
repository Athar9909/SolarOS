import { DOC_CATEGORY_LABELS, formatINR, PROJECT_STATUS_LABELS, PROJECT_STATUSES, type PaymentMethod, type ProjectStatus, type SettlementStatus } from '@solar/shared';
import { db, tx } from '../db/store.js';
import type { DB, Invoice, Order, Payment } from '../db/types.js';
import { badRequest, conflict, forbidden, illegal, notFound } from '../lib/errors.js';
import { addDays, istDate, nowIso } from '../lib/time.js';
import { nextNumber, stamp, touch } from '../lib/util.js';
import { addActivity, audit, authorize, escalationRecipients, leadInScope, notify, requireLeadAccess, roleOf, usersWithRole, type Ctx } from './core.js';

// ---------------- balances ----------------

export function confirmedPaid(d: DB, invoiceId: string): number {
  return d.payments.filter((p) => p.invoiceId === invoiceId && p.status === 'CONFIRMED').reduce((a, p) => a + p.amountPaise, 0);
}
export function pendingAmount(d: DB, invoiceId: string): number {
  return d.payments.filter((p) => p.invoiceId === invoiceId && p.status === 'PENDING').reduce((a, p) => a + p.amountPaise, 0);
}
export function invoiceBalance(d: DB, inv: Invoice): number {
  if (inv.status !== 'ISSUED') return inv.status === 'VOID' ? 0 : inv.totalPaise;
  return inv.totalPaise - confirmedPaid(d, inv.id);
}
export function settlement(d: DB, inv: Invoice): SettlementStatus {
  const paid = confirmedPaid(d, inv.id);
  if (paid <= 0) return 'UNPAID';
  return paid >= inv.totalPaise ? 'PAID' : 'PARTIAL';
}
export function activeInvoice(d: DB, orderId: string): Invoice | undefined {
  return d.invoices.find((i) => i.orderId === orderId && i.status === 'ISSUED') ?? d.invoices.find((i) => i.orderId === orderId && i.status === 'DRAFT');
}

// ---------------- invoices ----------------

export function createInvoiceDraft(d: DB, order: Order, replacesInvoiceId: string | null = null): Invoice {
  const q = order.quoteSnapshot;
  const inv: Invoice = stamp({
    invoiceNo: null,
    orderId: order.id,
    customerId: order.customerId,
    status: 'DRAFT' as const,
    items: q.items.map((i) => ({ description: i.description, quantity: i.quantity, unitPricePaise: i.unitPricePaise, lineTotalPaise: i.lineTotalPaise })),
    subtotalPaise: q.subtotalPaise,
    discountPaise: q.discountPaise,
    taxablePaise: q.taxablePaise,
    taxBps: q.taxBps,
    taxPaise: q.taxPaise,
    totalPaise: q.totalPaise,
    issuedAt: null,
    issuedById: null,
    dueDate: null,
    voidedAt: null,
    voidReason: null,
    replacesInvoiceId,
  });
  d.invoices.push(inv);
  return inv;
}

export function issueInvoiceInTx(d: DB, ctx: Ctx, order: Order, inv: Invoice): Invoice {
  if (inv.status === 'ISSUED') return inv; // idempotent
  if (inv.status !== 'DRAFT') throw illegal('Only draft invoices can be issued');
  inv.status = 'ISSUED';
  inv.invoiceNo = nextNumber(d, 'invoice', d.settings.invoice.prefix, 4, true);
  inv.issuedAt = nowIso();
  inv.issuedById = ctx.user.id;
  inv.dueDate = addDays(istDate(), d.settings.invoice.paymentTermsDays);
  touch(inv);
  addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx.user.id, type: 'INVOICE', title: `Invoice ${inv.invoiceNo} issued · ${formatINR(inv.totalPaise)}`, notes: `Due ${inv.dueDate}` });
  audit(d, ctx, 'invoice.issue', 'Invoice', inv.id, { status: 'DRAFT' }, { status: 'ISSUED', invoiceNo: inv.invoiceNo, totalPaise: inv.totalPaise });
  return inv;
}

function orderForInvoice(d: DB, inv: Invoice) {
  return d.orders.find((o) => o.id === inv.orderId)!;
}
function leadForOrder(d: DB, o: Order) {
  return d.leads.find((l) => l.id === o.leadId)!;
}

export function issueInvoice(ctx: Ctx, orderId: string) {
  return tx((d) => {
    const order = d.orders.find((o) => o.id === orderId);
    if (!order) throw notFound('Order');
    requireLeadAccess(ctx, leadForOrder(d, order), 'invoices', 'issue');
    if (order.status === 'CANCELLED') throw illegal('Order is cancelled');
    const issued = d.invoices.find((i) => i.orderId === order.id && i.status === 'ISSUED');
    if (issued) return issued; // retry-safe: never issues twice
    const draft = d.invoices.find((i) => i.orderId === order.id && i.status === 'DRAFT') ?? createInvoiceDraft(d, order);
    return issueInvoiceInTx(d, ctx, order, draft);
  });
}

/** Delete a draft invoice (never issued, no number, no payments). Issuing again creates a fresh draft. */
export function deleteDraftInvoice(ctx: Ctx, invoiceId: string) {
  return tx((d) => {
    const inv = d.invoices.find((i) => i.id === invoiceId);
    if (!inv) throw notFound('Invoice');
    const order = orderForInvoice(d, inv);
    requireLeadAccess(ctx, leadForOrder(d, order), 'invoices', 'issue');
    if (inv.status !== 'DRAFT') throw illegal('Only draft invoices can be deleted. Issued invoices are voided instead.');
    if (d.payments.some((p) => p.invoiceId === inv.id)) throw illegal('This draft has payments recorded against it');
    d.invoices = d.invoices.filter((i) => i.id !== inv.id);
    addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx.user.id, type: 'INVOICE', title: `Draft invoice for ${order.orderNo} deleted` });
    audit(d, ctx, 'invoice.delete', 'Invoice', inv.id, { status: 'DRAFT', orderNo: order.orderNo, totalPaise: inv.totalPaise }, null);
    return { deleted: true };
  });
}

export function voidInvoice(ctx: Ctx, invoiceId: string, reason: string) {
  return tx((d) => {
    const inv = d.invoices.find((i) => i.id === invoiceId);
    if (!inv) throw notFound('Invoice');
    const order = orderForInvoice(d, inv);
    requireLeadAccess(ctx, leadForOrder(d, order), 'invoices', 'void');
    if (inv.status !== 'ISSUED') throw illegal('Only issued invoices can be voided');
    if (!reason?.trim()) throw badRequest('A reason is required to void an invoice', { reason: 'Required' });
    if (d.payments.some((p) => p.invoiceId === inv.id && (p.status === 'CONFIRMED' || p.status === 'PENDING')))
      throw illegal('Reverse or reject the payments on this invoice before voiding it');
    inv.status = 'VOID';
    inv.voidedAt = nowIso();
    inv.voidReason = reason;
    touch(inv);
    const replacement = createInvoiceDraft(d, order, inv.id);
    addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx.user.id, type: 'INVOICE', title: `Invoice ${inv.invoiceNo} voided — replacement draft created`, notes: reason });
    audit(d, ctx, 'invoice.void', 'Invoice', inv.id, { status: 'ISSUED' }, { status: 'VOID', replacementId: replacement.id }, reason);
    return { voided: inv, replacement };
  });
}

// ---------------- payments ----------------

export interface PaymentInput {
  amountPaise: number;
  method: PaymentMethod;
  reference?: string;
  paidOn: string;
  notes?: string;
  idempotencyKey: string;
  proofDocumentId?: string | null;
}

export function recordPayment(ctx: Ctx, invoiceId: string, input: PaymentInput) {
  return tx((d) => {
    const inv = d.invoices.find((i) => i.id === invoiceId);
    if (!inv) throw notFound('Invoice');
    const order = orderForInvoice(d, inv);
    requireLeadAccess(ctx, leadForOrder(d, order), 'payments', 'record');
    const dup = d.payments.find((p) => p.idempotencyKey === input.idempotencyKey);
    if (dup) return { payment: dup, duplicate: true };
    if (inv.status !== 'ISSUED') throw illegal('Payments can only be recorded against an issued invoice');
    if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) throw badRequest('Amount must be positive', { amountPaise: 'Must be greater than zero' });
    const ref = (input.reference ?? '').trim();
    if (ref && d.payments.some((p) => p.invoiceId === inv.id && p.reference.toLowerCase() === ref.toLowerCase() && p.status !== 'REJECTED'))
      throw conflict(`A payment with reference "${ref}" already exists on this invoice`, 'DUPLICATE_REFERENCE');
    const available = invoiceBalance(d, inv) - pendingAmount(d, inv.id);
    if (input.amountPaise > available)
      throw conflict(`Amount exceeds the remaining balance (${formatINR(Math.max(available, 0))} after pending payments). Overpayment is not allowed.`, 'OVERPAYMENT');
    const p: Payment = stamp({
      paymentNo: nextNumber(d, 'payment', 'PAY', 4, true),
      invoiceId: inv.id,
      amountPaise: input.amountPaise,
      method: input.method,
      reference: ref,
      paidOn: input.paidOn,
      notes: input.notes ?? '',
      status: 'PENDING' as const,
      idempotencyKey: input.idempotencyKey,
      proofDocumentId: input.proofDocumentId ?? null,
      recordedById: ctx.user.id,
      confirmedById: null,
      confirmedAt: null,
      rejectedReason: null,
      reversedById: null,
      reversedAt: null,
      reverseReason: null,
    });
    d.payments.push(p);
    addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx.user.id, type: 'PAYMENT', title: `Payment ${p.paymentNo} recorded · ${formatINR(p.amountPaise)} (pending confirmation)`, notes: `${p.method}${ref ? ` · ref ${ref}` : ''}` });
    audit(d, ctx, 'payment.record', 'Payment', p.id, null, { amountPaise: p.amountPaise, invoiceId: inv.id, status: 'PENDING' });
    for (const u of usersWithRole(d, 'FINANCE'))
      if (u.id !== ctx.user.id) notify(d, u.id, { type: 'PAYMENT_PENDING', title: `Payment to confirm: ${formatINR(p.amountPaise)}`, body: `${inv.invoiceNo} · ${p.method}`, link: `/payments` });
    return { payment: p, duplicate: false };
  });
}

function paymentCtx(d: DB, ctx: Ctx, paymentId: string, action: string) {
  authorize(ctx, 'payments', action); // deny by default before revealing whether the record exists
  const p = d.payments.find((x) => x.id === paymentId);
  if (!p) throw notFound('Payment');
  const inv = d.invoices.find((i) => i.id === p.invoiceId)!;
  const order = orderForInvoice(d, inv);
  requireLeadAccess(ctx, leadForOrder(d, order), 'payments', action);
  return { p, inv, order };
}

export function confirmPayment(ctx: Ctx, paymentId: string) {
  return tx((d) => {
    const { p, inv, order } = paymentCtx(d, ctx, paymentId, 'confirm');
    if (p.status === 'CONFIRMED') return p; // idempotent
    if (p.status !== 'PENDING') throw illegal(`Payment is ${p.status.toLowerCase()}`);
    if (inv.status !== 'ISSUED') throw illegal('Invoice is not issued');
    const balance = invoiceBalance(d, inv);
    if (p.amountPaise > balance) throw conflict(`Confirming would overpay the invoice (balance ${formatINR(balance)})`, 'OVERPAYMENT');
    p.status = 'CONFIRMED';
    p.confirmedById = ctx.user.id;
    p.confirmedAt = nowIso();
    touch(p);
    const newBalance = invoiceBalance(d, inv);
    addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx.user.id, type: 'PAYMENT', title: `Payment confirmed · ${formatINR(p.amountPaise)}`, notes: `Balance now ${formatINR(newBalance)}` });
    audit(d, ctx, 'payment.confirm', 'Payment', p.id, { status: 'PENDING' }, { status: 'CONFIRMED', balanceAfterPaise: newBalance });
    notify(d, order.salesOwnerId, { type: 'PAYMENT_CONFIRMED', title: `Payment received: ${formatINR(p.amountPaise)}`, body: `${order.orderNo} · balance ${formatINR(newBalance)}`, link: `/orders/${order.id}` });
    tryCloseOrder(d, order, ctx);
    return p;
  });
}

export function rejectPayment(ctx: Ctx, paymentId: string, reason: string) {
  return tx((d) => {
    const { p, order } = paymentCtx(d, ctx, paymentId, 'confirm');
    if (p.status !== 'PENDING') throw illegal('Only pending payments can be rejected');
    if (!reason?.trim()) throw badRequest('A reason is required', { reason: 'Required' });
    p.status = 'REJECTED';
    p.rejectedReason = reason;
    touch(p);
    addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx.user.id, type: 'PAYMENT', title: `Payment ${p.paymentNo} rejected`, notes: reason });
    audit(d, ctx, 'payment.reject', 'Payment', p.id, { status: 'PENDING' }, { status: 'REJECTED' }, reason);
    return p;
  });
}

export function reversePayment(ctx: Ctx, paymentId: string, reason: string) {
  return tx((d) => {
    const { p, inv, order } = paymentCtx(d, ctx, paymentId, 'reverse');
    if (p.status !== 'CONFIRMED') throw illegal('Only confirmed payments can be reversed');
    if (!reason?.trim()) throw badRequest('A reason is required', { reason: 'Required' });
    p.status = 'REVERSED';
    p.reversedById = ctx.user.id;
    p.reversedAt = nowIso();
    p.reverseReason = reason;
    touch(p);
    if (order.status === 'CLOSED') {
      order.status = 'OPEN';
      order.closedAt = null;
      touch(order);
      addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx.user.id, type: 'ORDER', title: `Order ${order.orderNo} re-opened — payment reversed` });
    }
    addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx.user.id, type: 'PAYMENT', title: `Payment ${p.paymentNo} reversed · ${formatINR(p.amountPaise)}`, notes: `${reason}. Balance ${formatINR(invoiceBalance(d, inv))}` });
    audit(d, ctx, 'payment.reverse', 'Payment', p.id, { status: 'CONFIRMED' }, { status: 'REVERSED' }, reason);
    return p;
  });
}

// ---------------- installation & closure ----------------

export function closureBlockers(d: DB, order: Order): string[] {
  if (order.status === 'CANCELLED') return ['Order cancelled'];
  const b: string[] = [];
  const inv = activeInvoice(d, order.id);
  if (!inv || inv.status !== 'ISSUED') b.push('Invoice not issued');
  else {
    const bal = invoiceBalance(d, inv);
    if (bal > 0) b.push(`Balance due ${formatINR(bal)}`);
  }
  if (order.projectStatus !== 'HANDOVER_COMPLETE') b.push(`Installation ${PROJECT_STATUS_LABELS[order.projectStatus].toLowerCase()} — handover pending`);
  for (const cat of d.settings.documents.requiredForClosure)
    if (!d.documents.some((x) => x.leadId === order.leadId && x.category === cat && x.status === 'APPROVED')) b.push(`${DOC_CATEGORY_LABELS[cat]} not approved`);
  return b;
}

export function tryCloseOrder(d: DB, order: Order, ctx: Ctx | null) {
  if (order.status !== 'OPEN' || closureBlockers(d, order).length) return false;
  order.status = 'CLOSED';
  order.closedAt = nowIso();
  touch(order);
  if (!d.warranties.some((w) => w.orderId === order.id)) {
    const start = istDate(order.handoverAt ?? nowIso());
    const [y, m, dd] = start.split('-');
    d.warranties.push(
      stamp({
        orderId: order.id,
        startDate: start,
        endDate: `${Number(y) + d.settings.warrantyYears}-${m}-${dd}`,
        equipment: order.quoteSnapshot.items.filter((i) => i.kind === 'PANEL' || i.kind === 'INVERTER').map((i) => `${i.description} × ${i.quantity}`),
      }),
    );
  }
  addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx?.user.id ?? null, type: 'ORDER', title: `Order ${order.orderNo} closed — fully paid and handed over`, notes: `Warranty record created (${d.settings.warrantyYears} years)` });
  audit(d, ctx, 'order.close', 'Order', order.id, { status: 'OPEN' }, { status: 'CLOSED' });
  notify(d, order.salesOwnerId, { type: 'ORDER_CLOSED', title: `Order closed: ${order.orderNo}`, body: 'Fully paid and handed over. Warranty started.', link: `/orders/${order.id}` });
  for (const m of escalationRecipients(d)) notify(d, m, { type: 'ORDER_CLOSED', title: `Order closed: ${order.orderNo}`, body: 'Fully paid and handed over.', link: `/orders/${order.id}` });
  return true;
}

export interface InstallationPatch {
  installerId?: string | null;
  scheduledDate?: string | null;
  projectStatus?: ProjectStatus;
  checklist?: Partial<Order['checklist']>;
  installationNotes?: string;
  netMeteringRef?: string;
  subsidyRef?: string;
}

export function updateInstallation(ctx: Ctx, orderId: string, patch: InstallationPatch) {
  return tx((d) => {
    const order = d.orders.find((o) => o.id === orderId);
    if (!order) throw notFound('Order');
    const lead = leadForOrder(d, order);
    const scope = requireLeadAccess(ctx, lead, 'orders', 'update');
    if (order.status !== 'OPEN') throw illegal(`Order is ${order.status.toLowerCase()}`);
    const before = { projectStatus: order.projectStatus, installerId: order.installerId, scheduledDate: order.scheduledDate, checklist: { ...order.checklist } };
    if (patch.installerId !== undefined && patch.installerId !== order.installerId) {
      if (scope === 'assigned') throw forbidden('Only managers can (re)assign installers');
      if (patch.installerId) {
        const u = d.users.find((x) => x.id === patch.installerId && x.active);
        if (!u || roleOf(d, u).permissions['orders.update'] !== 'assigned') throw badRequest('Choose an active installer', { installerId: 'Invalid installer' });
        notify(d, u.id, { type: 'INSTALL_ASSIGNED', title: `Installation assigned: ${order.orderNo}`, body: `${lead.fullName} · ${lead.city}`, link: `/orders/${order.id}` });
      }
      order.installerId = patch.installerId;
    }
    if (patch.scheduledDate !== undefined) order.scheduledDate = patch.scheduledDate;
    if (patch.checklist) Object.assign(order.checklist, patch.checklist);
    if (patch.installationNotes !== undefined) order.installationNotes = patch.installationNotes;
    if (patch.netMeteringRef !== undefined) order.netMeteringRef = patch.netMeteringRef;
    if (patch.subsidyRef !== undefined) order.subsidyRef = patch.subsidyRef;

    if (patch.projectStatus && patch.projectStatus !== order.projectStatus) {
      const from = PROJECT_STATUSES.indexOf(order.projectStatus);
      const to = PROJECT_STATUSES.indexOf(patch.projectStatus);
      if (to !== from + 1) throw illegal(`Move installation one step at a time (next: ${PROJECT_STATUS_LABELS[PROJECT_STATUSES[from + 1]] ?? 'none'})`);
      const c = order.checklist;
      if (patch.projectStatus === 'SCHEDULED' && (!order.installerId || !order.scheduledDate)) throw illegal('Assign an installer and date before scheduling');
      if (patch.projectStatus === 'INSTALLED' && !(c.equipment && c.photos && c.testing)) throw illegal('Complete the equipment, photos and testing checklist items first');
      if (patch.projectStatus === 'HANDOVER_COMPLETE' && !c.acknowledgement) throw illegal('Record customer acknowledgement before handover');
      order.projectStatus = patch.projectStatus;
      const now = nowIso();
      if (patch.projectStatus === 'IN_PROGRESS') order.startedAt = now;
      if (patch.projectStatus === 'INSTALLED') order.installedAt = now;
      if (patch.projectStatus === 'HANDOVER_COMPLETE') order.handoverAt = now;
      addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx.user.id, type: 'INSTALLATION', title: `Installation: ${PROJECT_STATUS_LABELS[patch.projectStatus]}`, notes: patch.installationNotes ?? '' });
      notify(d, order.salesOwnerId, { type: 'INSTALL_PROGRESS', title: `${order.orderNo}: ${PROJECT_STATUS_LABELS[patch.projectStatus]}`, body: lead.fullName, link: `/orders/${order.id}` });
    } else {
      addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx.user.id, type: 'INSTALLATION', title: 'Installation details updated' });
    }
    touch(order);
    audit(d, ctx, 'order.installation_update', 'Order', order.id, before, { projectStatus: order.projectStatus, installerId: order.installerId, scheduledDate: order.scheduledDate, checklist: order.checklist });
    tryCloseOrder(d, order, ctx);
    return order;
  });
}

export function cancelOrder(ctx: Ctx, orderId: string, reason: string) {
  return tx((d) => {
    const order = d.orders.find((o) => o.id === orderId);
    if (!order) throw notFound('Order');
    requireLeadAccess(ctx, leadForOrder(d, order), 'orders', 'cancel');
    if (order.status !== 'OPEN') throw illegal(`Order is already ${order.status.toLowerCase()}`);
    if (!reason?.trim()) throw badRequest('A cancellation reason is required', { reason: 'Required' });
    order.status = 'CANCELLED';
    order.cancelledAt = nowIso();
    order.cancelReason = reason;
    touch(order);
    const paid = d.invoices.filter((i) => i.orderId === order.id).reduce((a, i) => a + confirmedPaid(d, i.id), 0);
    addActivity(d, { leadId: order.leadId, orderId: order.id, actorId: ctx.user.id, type: 'ORDER', title: `Order ${order.orderNo} cancelled`, notes: `${reason}${paid ? ` · ${formatINR(paid)} collected — refund to be reviewed by finance (no automatic refund)` : ''}` });
    audit(d, ctx, 'order.cancel', 'Order', order.id, { status: 'OPEN' }, { status: 'CANCELLED' }, reason);
    for (const u of usersWithRole(d, 'FINANCE')) notify(d, u.id, { type: 'ORDER_CANCELLED', title: `Order cancelled: ${order.orderNo}`, body: paid ? `Review refund of ${formatINR(paid)}` : reason, link: `/orders/${order.id}` });
    return order;
  });
}

// ---------------- read models ----------------

export function invoiceView(d: DB, inv: Invoice) {
  const order = orderForInvoice(d, inv);
  const customer = d.customers.find((c) => c.id === inv.customerId);
  const paid = confirmedPaid(d, inv.id);
  return {
    ...inv,
    orderNo: order.orderNo,
    leadId: order.leadId,
    customerName: customer?.name ?? '',
    customerNo: customer?.customerNo ?? '',
    paidPaise: paid,
    pendingPaise: pendingAmount(d, inv.id),
    balancePaise: invoiceBalance(d, inv),
    settlement: settlement(d, inv),
    overdue: inv.status === 'ISSUED' && !!inv.dueDate && inv.dueDate < istDate() && invoiceBalance(d, inv) > 0,
  };
}

export function paymentView(d: DB, p: Payment) {
  const inv = d.invoices.find((i) => i.id === p.invoiceId)!;
  const order = orderForInvoice(d, inv);
  const customer = d.customers.find((c) => c.id === inv.customerId);
  const name = (id: string | null) => d.users.find((u) => u.id === id)?.name ?? null;
  return {
    ...p,
    invoiceNo: inv.invoiceNo,
    orderId: order.id,
    orderNo: order.orderNo,
    customerName: customer?.name ?? '',
    recordedByName: name(p.recordedById),
    confirmedByName: name(p.confirmedById),
    reversedByName: name(p.reversedById),
  };
}

export function orderView(d: DB, o: Order) {
  const lead = leadForOrder(d, o);
  const customer = d.customers.find((c) => c.id === o.customerId);
  const inv = activeInvoice(d, o.id);
  return {
    ...o,
    quoteSnapshot: undefined,
    quoteNo: o.quoteSnapshot.quoteNo,
    quoteVersion: o.quoteSnapshot.version,
    capacityKw: o.quoteSnapshot.capacityKw,
    customerName: customer?.name ?? lead.fullName,
    customerNo: customer?.customerNo ?? '',
    city: lead.city,
    leadNo: lead.leadNo,
    salesOwnerName: d.users.find((u) => u.id === o.salesOwnerId)?.name ?? null,
    installerName: d.users.find((u) => u.id === o.installerId)?.name ?? null,
    invoiceId: inv?.id ?? null,
    invoiceNo: inv?.invoiceNo ?? null,
    invoiceStatus: inv?.status ?? null,
    balancePaise: inv ? invoiceBalance(d, inv) : o.totalPaise,
    paidPaise: inv ? confirmedPaid(d, inv.id) : 0,
    settlement: inv && inv.status === 'ISSUED' ? settlement(d, inv) : 'UNPAID',
    blockers: o.status === 'OPEN' ? closureBlockers(d, o) : [],
  };
}

export function ordersVisible(ctx: Ctx) {
  const d = db();
  const scope = authorize(ctx, 'orders', 'read');
  return d.orders.filter((o) => leadInScope(d, ctx, leadForOrder(d, o), scope));
}
