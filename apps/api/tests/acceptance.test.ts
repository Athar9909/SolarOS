// End-to-end acceptance tests (spec §15) against the real HTTP API with an isolated data dir.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solar-crm-test-'));
process.env.DATA_DIR = dataDir;
process.env.LOG_SILENT = 'true';
process.env.DISABLE_JOBS = 'true';

const { buildSeedDb } = await import('../src/seed/seed.js');
const store = await import('../src/db/store.js');
const { createApp } = await import('../src/app.js');
const { minimalPdf } = await import('../src/seed/samplefiles.js');

let server: Server;
let base = '';

class Client {
  cookie = '';
  constructor(public email: string) {}
  async login() {
    const r = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: this.email, password: 'Demo@123' }) });
    assert.equal(r.status, 200, `login ${this.email}`);
    this.cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
    return this;
  }
  async req(method: string, url: string, body?: unknown) {
    const r = await fetch(`${base}/api/v1${url}`, { method, headers: { 'content-type': 'application/json', cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: r.status, body: json };
  }
  get = (u: string) => this.req('GET', u);
  post = (u: string, b: unknown = {}) => this.req('POST', u, b);
  patch = (u: string, b: unknown) => this.req('PATCH', u, b);
  del = (u: string, b?: unknown) => this.req('DELETE', u, b);
  async upload(leadId: string, category: string, file: Buffer, name: string, documentId?: string) {
    const fd = new FormData();
    fd.append('leadId', leadId);
    fd.append('category', category);
    if (documentId) fd.append('documentId', documentId);
    fd.append('file', new Blob([file]), name);
    const r = await fetch(`${base}/api/v1/documents`, { method: 'POST', headers: { cookie: this.cookie }, body: fd });
    return { status: r.status, body: await r.json() };
  }
}

let admin: Client, manager: Client, amit: Client, neha: Client, rohit: Client, field: Client, finance: Client;
const users: Record<string, string> = {};

before(async () => {
  store.replaceDb(buildSeedDb());
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  [admin, manager, amit, neha, rohit, field, finance] = await Promise.all(
    ['admin', 'manager', 'amit', 'neha', 'rohit', 'field', 'finance'].map((n) => new Client(`${n}@solaros.example`).login()),
  );
  for (const u of store.db().users) users[u.email.split('@')[0]] = u.id;
});
after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const ctx: Record<string, any> = {};

describe('Lead intake, dedup and assignment', () => {
  it('three sources create three leads with round-robin owners Amit → Neha → Rohit', async () => {
    const owners: string[] = [];
    for (const s of ['META', 'GOOGLE', 'JUSTDIAL']) {
      const r = await admin.post(`/integrations/${s}/test-event`, { kind: 'new' });
      assert.equal(r.status, 200);
      assert.equal(r.body.ingestionStatus, 'PROCESSED');
      assert.equal(r.body.assignmentStatus, 'ASSIGNED');
      owners.push(r.body.assignedEmployeeId);
      const lead = (await admin.get(`/leads/${r.body.leadId}`)).body.lead;
      assert.equal(lead.source, s);
      ctx[s] = r.body;
    }
    assert.deepEqual(owners, [users.amit, users.neha, users.rohit]);
  });

  it('replaying the same event creates no new lead or assignment', async () => {
    const leadsBefore = store.db().leads.length;
    const histBefore = store.db().assignmentHistory.length;
    const r = await admin.post('/integrations/META/test-event', { kind: 'replay' });
    assert.equal(r.body.ingestionStatus, 'DUPLICATE_DELIVERY');
    assert.equal(r.body.leadId, ctx.META.leadId);
    assert.equal(store.db().leads.length, leadsBefore);
    assert.equal(store.db().assignmentHistory.length, histBefore);
  });

  it('same phone from another source appends a touchpoint and keeps owner/stage', async () => {
    const before = (await admin.get(`/leads/${ctx.META.leadId}`)).body;
    const r = await admin.post('/integrations/GOOGLE/test-event', { kind: 'new', payload: { phone: ctx.META.payload.phone, fullName: 'Someone Else' } });
    assert.equal(r.body.ingestionStatus, 'DUPLICATE');
    assert.equal(r.body.leadId, ctx.META.leadId);
    const afterDetail = (await admin.get(`/leads/${ctx.META.leadId}`)).body;
    assert.equal(afterDetail.lead.ownerId, before.lead.ownerId);
    assert.equal(afterDetail.lead.stage, before.lead.stage);
    assert.equal(afterDetail.lead.source, 'META');
    assert.equal(afterDetail.touchpoints.length, 2);
  });

  it('invalid phone/email goes to the review queue with a reason', async () => {
    const r = await admin.post('/integrations/JUSTDIAL/test-event', { kind: 'invalid' });
    assert.equal(r.body.ingestionStatus, 'NEEDS_REVIEW');
    const q = await admin.get('/integration-events?review=open');
    const ev = q.body.items.find((e: any) => e.id === r.body.eventId);
    assert.match(ev.errorMessage, /not a valid Indian mobile/);
  });

  it('concurrent new leads never double-assign and respect rotation', async () => {
    const before = store.db().leads.length;
    const results = await Promise.all(Array.from({ length: 9 }, () => admin.post('/integrations/META/test-event', { kind: 'new' })));
    assert.equal(store.db().leads.length, before + 9);
    const counts: Record<string, number> = {};
    for (const r of results) counts[r.body.assignedEmployeeId] = (counts[r.body.assignedEmployeeId] ?? 0) + 1;
    assert.deepEqual(Object.values(counts).sort(), [3, 3, 3]);
    for (const r of results) assert.equal(store.db().assignmentHistory.filter((h) => h.leadId === r.body.leadId).length, 1);
  });

  it('with all employees unavailable, the lead stays unassigned and managers are alerted', async () => {
    for (const n of ['amit', 'neha', 'rohit']) assert.equal((await manager.patch(`/employees/${users[n]}`, { acceptingLeads: false })).status, 200);
    const r = await admin.post('/integrations/GOOGLE/test-event', { kind: 'new' });
    assert.equal(r.body.assignmentStatus, 'UNASSIGNED');
    assert.equal(r.body.assignedEmployeeId, null);
    const notes = (await manager.get('/notifications')).body.items;
    assert.ok(notes.some((n: any) => n.type === 'LEAD_UNASSIGNED' && n.link.includes(r.body.leadId)));
    // availability restored -> queue retried automatically
    for (const n of ['amit', 'neha', 'rohit']) await manager.patch(`/employees/${users[n]}`, { acceptingLeads: true });
    assert.ok(store.db().leads.find((l) => l.id === r.body.leadId)!.ownerId);
  });
});

describe('Ownership and permissions', () => {
  it('reassignment preserves history and revokes former owner access', async () => {
    const leadId = ctx.GOOGLE.leadId; // owned by Neha
    const r = await manager.post(`/leads/${leadId}/assign`, { ownerId: users.amit, reason: 'Neha on field visit' });
    assert.equal(r.status, 200);
    const detail = (await manager.get(`/leads/${leadId}`)).body;
    assert.equal(detail.assignmentHistory.length, 2);
    assert.equal((await neha.get(`/leads/${leadId}`)).status, 403);
    assert.equal((await neha.post(`/leads/${leadId}/activities`, { type: 'NOTE', notes: 'x' })).status, 403);
  });

  it("a sales executive cannot read or edit another employee's lead", async () => {
    const r = await rohit.get(`/leads/${ctx.META.leadId}`); // Amit's
    assert.equal(r.status, 403);
    const p = await rohit.patch(`/leads/${ctx.META.leadId}`, { version: 1, city: 'Hacked' });
    assert.equal(p.status, 403);
    const denied = store.db().auditLogs.filter((a) => a.outcome === 'DENIED' && a.actorId === users.rohit);
    assert.ok(denied.length >= 2);
  });

  it('sales cannot reach admin-only APIs', async () => {
    assert.equal((await amit.get('/roles')).status, 403);
    assert.equal((await amit.patch('/settings', { settings: {} })).status, 403);
    assert.equal((await amit.post(`/payments/x/confirm`)).status, 403);
  });
});

describe('Sales workflow → order → invoice → payments → closure', () => {
  let leadId: string;
  let quoteId: string;
  let orderId: string;
  let invoiceId: string;

  it('logging a call sets first contact, moves to CONTACTED and schedules a follow-up', async () => {
    leadId = ctx.META.leadId; // Amit
    const due = new Date(Date.now() + 86400000).toISOString();
    const r = await amit.post(`/leads/${leadId}/activities`, { type: 'CALL', outcome: 'CONNECTED', durationSec: 240, notes: 'Interested in 3 kW', nextFollowUp: { title: 'Send details', dueAt: due } });
    assert.equal(r.status, 201);
    assert.equal(r.body.lead.stage, 'CONTACTED');
    assert.ok(r.body.lead.firstContactAt);
    const tl = (await amit.get(`/leads/${leadId}/timeline`)).body.items;
    assert.ok(tl.some((a: any) => a.type === 'CALL'));
    assert.ok(tl.some((a: any) => a.type === 'FOLLOW_UP'));
  });

  it('cannot jump to WON or skip requirements', async () => {
    assert.equal((await amit.post(`/leads/${leadId}/transition`, { to: 'WON' })).status, 422);
    const q = await amit.post(`/leads/${leadId}/transition`, { to: 'QUALIFIED' });
    assert.equal(q.status, 422);
    assert.equal(q.body.code, 'REQUIREMENTS_MISSING');
  });

  it('qualifies with requirement, survey is planned and completed', async () => {
    const lead = (await amit.get(`/leads/${leadId}`)).body.lead;
    const stale = await amit.patch(`/leads/${leadId}`, { version: lead.version - 1, city: 'Lucknow' });
    assert.equal(stale.status, 409);
    assert.equal((await amit.patch(`/leads/${leadId}`, { version: lead.version, address: '21 Demo Lane, Lucknow', requirementKw: 3, estimatedBudgetPaise: 18000000 })).status, 200);
    assert.equal((await amit.post(`/leads/${leadId}/transition`, { to: 'QUALIFIED' })).status, 200);
    const s = await amit.post('/surveys', { leadId, surveyorId: users.field, appointmentAt: new Date().toISOString() });
    assert.equal(s.status, 201);
    assert.equal((await field.patch(`/surveys/${s.body.id}`, { roofType: 'RCC flat', usableAreaSqft: 400, shading: 'Low', proposedKw: 3, feasibility: 'FEASIBLE', status: 'COMPLETED' })).status, 200);
    assert.equal((await amit.get(`/leads/${leadId}`)).body.lead.stage, 'SURVEY');
  });

  it('upload → reject → replacement version; unauthorised downloads denied', async () => {
    const bill = minimalPdf('Bill', ['Fictional']);
    const bad = await amit.upload(leadId, 'ELECTRICITY_BILL', Buffer.from('MZ fake exe'), 'virus.exe');
    assert.equal(bad.status, 400);
    const up = await amit.upload(leadId, 'ELECTRICITY_BILL', bill, 'bill.pdf');
    assert.equal(up.status, 201);
    const rej = await manager.post(`/documents/${up.body.id}/review`, { decision: 'REJECTED', note: 'Blurry, upload latest bill' });
    assert.equal(rej.status, 200);
    const v2 = await amit.upload(leadId, 'ELECTRICITY_BILL', bill, 'bill-v2.pdf', up.body.id);
    assert.equal(v2.body.currentVersion, 2);
    assert.equal(v2.body.versions.length, 2);
    assert.equal((await manager.post(`/documents/${up.body.id}/review`, { decision: 'APPROVED' })).status, 200);
    assert.equal((await rohit.get(`/documents/${up.body.id}/download`)).status, 403);
    assert.equal((await finance.get(`/documents/${up.body.id}/download`)).status, 403); // no order yet + category restricted
    const ok = await fetch(`${base}/api/v1/documents/${up.body.id}/download?version=1`, { headers: { cookie: amit.cookie } });
    assert.equal(ok.status, 200);
  });

  it('discount above threshold cannot be issued before manager approval', async () => {
    const items = [
      { kind: 'PANEL', description: 'Panel', quantity: 6, unitPricePaise: 1500000 },
      { kind: 'INVERTER', description: 'Inverter 3 kW', quantity: 1, unitPricePaise: 3200000 },
      { kind: 'MOUNTING', description: 'Mounting', quantity: 3, unitPricePaise: 600000 },
      { kind: 'LABOUR', description: 'Labour', quantity: 3, unitPricePaise: 400000 },
      { kind: 'OPTIONAL', description: 'Net meter', quantity: 1, unitPricePaise: 800000 },
    ];
    const q = await amit.post('/quotations', { leadId, capacityKw: 3, items, discountBps: 1500 });
    assert.equal(q.status, 201);
    assert.equal(q.body.requiresApproval, true);
    await amit.post(`/quotations/${q.body.id}/actions`, { action: 'submit' });
    const send = await amit.post(`/quotations/${q.body.id}/actions`, { action: 'send' });
    assert.equal(send.status, 422);
    assert.equal((await amit.post(`/quotations/${q.body.id}/actions`, { action: 'approve' })).status, 403);
    assert.equal((await manager.post(`/quotations/${q.body.id}/actions`, { action: 'reject_approval', note: 'Max 5%' })).status, 200);
    const upd = await amit.patch(`/quotations/${q.body.id}`, { discountBps: 0 });
    assert.equal(upd.body.totalPaise, 18000000); // INR 1,80,000 sample quotation
    assert.equal((await amit.post(`/quotations/${q.body.id}/actions`, { action: 'submit' })).body.quotation.status, 'APPROVED');
    assert.equal((await amit.post(`/quotations/${q.body.id}/actions`, { action: 'send' })).body.quotation.status, 'SENT');
    quoteId = q.body.id;
    const pdf = await fetch(`${base}/api/v1/quotations/${quoteId}/pdf`, { headers: { cookie: amit.cookie } });
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  });

  it('accepting twice yields exactly one order and one invoice', async () => {
    const a1 = await amit.post(`/quotations/${quoteId}/actions`, { action: 'accept', evidence: 'Signed copy received' });
    assert.equal(a1.status, 200, JSON.stringify(a1.body));
    const a2 = await amit.post(`/quotations/${quoteId}/actions`, { action: 'accept', evidence: 'again' });
    assert.equal(a2.body.order.id, a1.body.order.id);
    orderId = a1.body.order.id;
    assert.equal(store.db().orders.filter((o) => o.leadId === leadId).length, 1);
    assert.equal(store.db().invoices.filter((i) => i.orderId === orderId).length, 1);
    assert.equal((await amit.get(`/leads/${leadId}`)).body.lead.stage, 'WON');
    const i1 = await finance.post(`/orders/${orderId}/invoice`);
    const i2 = await finance.post(`/orders/${orderId}/invoice`);
    assert.equal(i1.body.invoiceNo, i2.body.invoiceNo);
    invoiceId = i1.body.id;
    assert.equal(i1.body.totalPaise, 18000000);
  });

  it('advance reduces the balance only once confirmed', async () => {
    const p = await finance.post(`/invoices/${invoiceId}/payments`, { amountPaise: 5400000, method: 'UPI', reference: 'UPI-T-1', paidOn: '2026-12-07', idempotencyKey: 'test-adv-0001' });
    assert.equal(p.status, 201);
    assert.equal((await finance.get(`/invoices/${invoiceId}`)).body.invoice.balancePaise, 18000000);
    assert.equal((await finance.post(`/payments/${p.body.payment.id}/confirm`)).status, 200);
    const inv = (await finance.get(`/invoices/${invoiceId}`)).body.invoice;
    assert.equal(inv.balancePaise, 12600000);
    assert.equal(inv.settlement, 'PARTIAL');
  });

  it('duplicate submission and overpayment are prevented', async () => {
    const dup = await finance.post(`/invoices/${invoiceId}/payments`, { amountPaise: 5400000, method: 'UPI', reference: 'UPI-T-1', paidOn: '2026-12-07', idempotencyKey: 'test-adv-0001' });
    assert.equal(dup.body.duplicate, true);
    const ref = await finance.post(`/invoices/${invoiceId}/payments`, { amountPaise: 1000, method: 'UPI', reference: 'upi-t-1', paidOn: '2026-12-07', idempotencyKey: 'test-ref-dup-1' });
    assert.equal(ref.status, 409);
    const over = await finance.post(`/invoices/${invoiceId}/payments`, { amountPaise: 12600001, method: 'BANK', paidOn: '2026-12-07', idempotencyKey: 'test-over-0001' });
    assert.equal(over.status, 409);
    assert.equal(over.body.code, 'OVERPAYMENT');
    assert.equal((await finance.get(`/invoices/${invoiceId}`)).body.invoice.balancePaise, 12600000);
  });

  it('installation complete with balance due keeps the order open with blockers', async () => {
    assert.equal((await manager.patch(`/orders/${orderId}/installation`, { installerId: users.field, scheduledDate: '2026-12-10', projectStatus: 'SCHEDULED' })).status, 200);
    assert.equal((await field.patch(`/orders/${orderId}/installation`, { projectStatus: 'IN_PROGRESS' })).status, 200);
    assert.equal((await field.patch(`/orders/${orderId}/installation`, { projectStatus: 'INSTALLED' })).status, 422);
    await field.patch(`/orders/${orderId}/installation`, { checklist: { equipment: true, photos: true, testing: true, acknowledgement: true } });
    await field.patch(`/orders/${orderId}/installation`, { projectStatus: 'INSTALLED' });
    await field.patch(`/orders/${orderId}/installation`, { projectStatus: 'HANDOVER_COMPLETE' });
    const cert = await field.upload(leadId, 'INSTALLATION_CERTIFICATE', minimalPdf('Cert', ['Fictional']), 'cert.pdf');
    assert.equal(cert.status, 201);
    await manager.post(`/documents/${cert.body.id}/review`, { decision: 'APPROVED' });
    const o = (await manager.get(`/orders/${orderId}`)).body;
    assert.equal(o.order.status, 'OPEN');
    assert.ok(o.blockers.some((b: string) => b.startsWith('Balance due')));
  });

  it('final payment closes the order; lead stays WON and warranty is created', async () => {
    const p = await finance.post(`/invoices/${invoiceId}/payments`, { amountPaise: 12600000, method: 'BANK', reference: 'NEFT-T-2', paidOn: '2026-12-07', idempotencyKey: 'test-final-0001' });
    await finance.post(`/payments/${p.body.payment.id}/confirm`);
    const o = (await manager.get(`/orders/${orderId}`)).body;
    assert.equal(o.order.status, 'CLOSED');
    assert.ok(o.warranty);
    assert.equal((await manager.get(`/leads/${leadId}`)).body.lead.stage, 'WON');
  });
});

describe('Reporting and persistence', () => {
  it('report export reconciles to persisted data and respects scope', async () => {
    const ov = (await admin.get('/reports/overview')).body;
    const d = store.db();
    const confirmedToday = d.payments.filter((p) => p.status === 'CONFIRMED' && p.paidOn >= ov.range.from && p.paidOn <= ov.range.to).reduce((a, p) => a + p.amountPaise, 0);
    assert.equal(ov.kpis.collectionsPaise, confirmedToday);
    const csv = await fetch(`${base}/api/v1/reports/export?type=summary`, { headers: { cookie: admin.cookie } });
    assert.match(await csv.text(), /Collections \(INR\)/);
    const amitView = (await amit.get('/reports/overview')).body;
    assert.ok(amitView.employees.every((e: any) => e.id === users.amit));
    assert.ok(amitView.kpis.newLeads < ov.kpis.newLeads);
  });

  it('data persists across a restart (reload from disk)', async () => {
    const count = store.db().leads.length;
    store.loadDb();
    assert.equal(store.db().leads.length, count);
    assert.equal((await admin.get('/auth/me')).status, 200);
  });

  it('cannot remove the last admin', async () => {
    const r = await admin.patch(`/employees/${users.admin}`, { active: false });
    assert.equal(r.status, 409);
  });
});

describe('Deleting records', () => {
  it('a lead with no history can be deleted by a manager (audited); a sales exec cannot', async () => {
    const ev = (await admin.post('/integrations/META/test-event', { kind: 'new' })).body;
    const id = ev.leadId;
    const eventId = store.db().ingestionEvents.find((e) => e.leadId === id)!.id;
    assert.equal((await amit.del(`/leads/${id}`, { reason: 'Spam enquiry' })).status, 403);
    assert.equal((await manager.del(`/leads/${id}`, {})).status, 400);
    const r = await manager.del(`/leads/${id}`, { reason: 'Spam enquiry' });
    assert.equal(r.status, 200);
    assert.equal((await manager.get(`/leads/${id}`)).status, 404);
    const d = store.db();
    assert.ok(!d.activities.some((a) => a.leadId === id) && !d.followUps.some((f) => f.leadId === id));
    assert.equal(d.ingestionEvents.find((e) => e.id === eventId)?.leadId, null, 'ingestion record kept for replay protection');
    assert.ok(d.auditLogs.some((a) => a.action === 'lead.delete' && a.entityId === id && a.note === 'Spam enquiry'));
  });

  it('a lead with commercial history cannot be deleted', async () => {
    const lead = store.db().leads.find((l) => store.db().quotations.some((q) => q.leadId === l.id))!;
    const r = await admin.del(`/leads/${lead.id}`, { reason: 'Cleanup' });
    assert.equal(r.status, 422);
    assert.equal(r.body.code, 'HAS_HISTORY');
  });

  it('only draft quotations can be deleted', async () => {
    const d = store.db();
    const sent = d.quotations.find((q) => q.status === 'SENT')!;
    assert.equal((await admin.del(`/quotations/${sent.id}`)).status, 422);
    const lead = d.leads.find((l) => l.id === sent.leadId)!;
    const revised = await admin.post(`/quotations/${sent.id}/actions`, { action: 'revise' });
    assert.equal(revised.status, 200);
    const draft = store.db().quotations.find((q) => q.previousVersionId === sent.id && q.status === 'DRAFT')!;
    assert.equal((await admin.del(`/quotations/${draft.id}`)).status, 200);
    assert.equal(store.db().quotations.find((q) => q.id === sent.id)!.supersededById, null, 'previous version is current again');
    assert.ok(store.db().auditLogs.some((a) => a.action === 'quotation.delete' && a.entityId === draft.id));
    void lead;
  });

  it('draft invoices can be deleted; issued invoices cannot (void instead)', async () => {
    const d = store.db();
    const issued = d.invoices.find((i) => i.status === 'ISSUED')!;
    assert.equal((await admin.del(`/invoices/${issued.id}`)).status, 422);
    const draft = d.invoices.find((i) => i.status === 'DRAFT' && !d.payments.some((p) => p.invoiceId === i.id));
    if (draft) {
      assert.equal((await finance.del(`/invoices/${draft.id}`)).status, 200);
      assert.ok(!store.db().invoices.some((i) => i.id === draft.id));
    }
  });
});
