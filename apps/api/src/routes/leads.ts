import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { CALL_OUTCOMES, INTEGRATION_SOURCES, LEAD_SOURCES, LEAD_STAGES, OPEN_STAGES, SOURCE_LABELS, STAGE_TRANSITIONS, type LeadSource } from '@solar/shared';
import { db, tx } from '../db/store.js';
import type { Lead } from '../db/types.js';
import { ctxOf } from '../lib/auth.js';
import { config } from '../lib/config.js';
import { AppError, badRequest, notFound } from '../lib/errors.js';
import { inIstRange, istDate } from '../lib/time.js';
import { paginate, toCsv, touch } from '../lib/util.js';
import { isSalesUser } from '../services/assignment.js';
import { audit, authorize, can, leadFilter, leadInScope, requireLeadAccess, scopeOf, userName } from '../services/core.js';
import { listDocuments } from '../services/documents.js';
import { orderView } from '../services/finance.js';
import { findMatches, ingest, normalize, resolveEvent } from '../services/ingestion.js';
import {
  addFollowUp,
  assignableEmployees,
  assignLead,
  bulkAssign,
  createLinkedOpportunity,
  deleteLead,
  getLead,
  leadHistory,
  leadPermissions,
  logActivity,
  serializeLead,
  transitionLead,
  transitionRequirements,
  updateFollowUp,
  updateLead,
} from '../services/leads.js';
import { quoteAction } from '../services/quotes.js';
import { slaBreached } from '../services/reports.js';
import { createSurvey, updateSurvey, waiveSurvey } from '../services/surveys.js';
import { param, parse, qnum, qs } from './helpers.js';

export const leadsRouter = Router();
export const webhookRouter = Router();

// ---------------- Leads ----------------

function filteredLeads(req: Parameters<typeof ctxOf>[0], action: 'read' | 'export' = 'read'): Lead[] {
  const ctx = ctxOf(req);
  authorize(ctx, 'leads', action);
  const d = db();
  const inScope = leadFilter(ctx, 'leads', action);
  let rows = d.leads.filter(inScope);
  const q = qs(req, 'q')?.toLowerCase();
  const stage = qs(req, 'stage');
  const source = qs(req, 'source');
  const owner = qs(req, 'ownerId');
  const branch = qs(req, 'branchId');
  const from = qs(req, 'from');
  const to = qs(req, 'to');
  if (qs(req, 'mine') === 'true') rows = rows.filter((l) => l.ownerId === ctx.user.id);
  if (q) rows = rows.filter((l) => `${l.fullName} ${l.phone ?? ''} ${l.email ?? ''} ${l.leadNo} ${l.city}`.toLowerCase().includes(q));
  if (stage === 'OPEN') rows = rows.filter((l) => OPEN_STAGES.includes(l.stage));
  else if (stage) rows = rows.filter((l) => stage.split(',').includes(l.stage));
  if (source) rows = rows.filter((l) => l.source === source);
  if (owner === 'unassigned') rows = rows.filter((l) => !l.ownerId && OPEN_STAGES.includes(l.stage));
  else if (owner) rows = rows.filter((l) => l.ownerId === owner);
  if (branch) rows = rows.filter((l) => l.branchId === branch);
  if (from || to) rows = rows.filter((l) => inIstRange(l.createdAt, from ?? '2000-01-01', to ?? '2999-12-31'));
  if (qs(req, 'sla') === 'overdue') rows = rows.filter((l) => slaBreached(d, l));
  if (qs(req, 'redistribute') === '1') rows = rows.filter((l) => l.needsRedistribution);
  if (qs(req, 'won') === '1') rows = rows.filter((l) => l.stage === 'WON' && (!from || inIstRange(l.wonAt, from, to ?? '2999-12-31')));
  const sort = qs(req, 'sort') ?? 'createdAt:desc';
  const [field, dir] = sort.split(':');
  rows.sort((a, b) => {
    const av = String((a as unknown as Record<string, unknown>)[field] ?? '');
    const bv = String((b as unknown as Record<string, unknown>)[field] ?? '');
    return dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
  });
  return rows;
}

leadsRouter.get('/leads', (req, res) => {
  const rows = filteredLeads(req);
  const d = db();
  if (qs(req, 'view') === 'kanban') return void res.json({ items: rows.slice(0, 600).map((l) => ({ ...serializeLead(d, l), slaBreached: slaBreached(d, l) })), total: rows.length });
  const page = paginate(rows, qnum(req, 'page', 1), qnum(req, 'pageSize', 20));
  res.json({ ...page, items: page.items.map((l) => ({ ...serializeLead(d, l), slaBreached: slaBreached(d, l), history: leadHistory(d, l) })) });
});

leadsRouter.get('/leads/export', (req, res) => {
  const ctx = ctxOf(req);
  const rows = filteredLeads(req, 'export');
  const d = db();
  const csv = toCsv(
    ['Lead no', 'Created (IST)', 'Name', 'Phone', 'Email', 'City', 'Source', 'Campaign', 'Stage', 'Owner', 'Requirement kW', 'First contact', 'Lost reason'],
    rows.map((l) => [l.leadNo, istDate(l.createdAt), l.fullName, l.phone, l.email, l.city, SOURCE_LABELS[l.source], l.campaign, l.stage, userName(d, l.ownerId), l.requirementKw, l.firstContactAt ? istDate(l.firstContactAt) : '', l.lostReason]),
  );
  tx((dd) => audit(dd, ctx, 'leads.export', 'Lead', null, null, { rows: rows.length }));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="leads-${istDate()}.csv"`);
  res.send('﻿' + csv);
});

const manualLeadSchema = z.object({
  fullName: z.string().trim().min(2, 'Name is required').max(80),
  phone: z.string().trim().max(20).optional().default(''),
  email: z.string().trim().max(120).optional().default(''),
  city: z.string().trim().max(60).default(''),
  postalCode: z.string().trim().max(10).default(''),
  systemInterestKw: z.number().min(0).max(1000).nullable().optional(),
  message: z.string().max(1000).default(''),
  campaign: z.string().max(80).default('Walk-in / referral'),
});

leadsRouter.post('/leads', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'leads', 'create');
  const body = parse(manualLeadSchema, req.body);
  const { errors } = normalize('MANUAL', body);
  if (errors.length) throw badRequest(errors.join('. '), Object.fromEntries(errors.map((e) => [e.toLowerCase().includes('email') ? 'email' : e.toLowerCase().includes('name') ? 'fullName' : 'phone', e])));
  const assignTo = isSalesUser(db(), ctx.user) && scopeOf(ctx.role, 'leads', 'read') === 'own' ? ctx.user.id : null;
  const result = ingest('MANUAL', { ...body, externalEventId: `manual-${crypto.randomUUID()}` }, ctx, { assignToUserId: assignTo });
  res.status(result.ingestionStatus === 'PROCESSED' ? 201 : 200).json(result);
});

leadsRouter.post('/leads/import', (req, res) => {
  const ctx = ctxOf(req);
  const scope = authorize(ctx, 'leads', 'create');
  if (scope !== 'all' && scope !== 'team') throw new AppError(403, 'FORBIDDEN', 'Only managers can import leads');
  const body = z.object({ rows: z.array(z.record(z.unknown())).min(1).max(500), dryRun: z.boolean().default(true) }).parse(req.body);
  const d = db();
  const seen = new Set<string>();
  const preview = body.rows.map((raw, i) => {
    const { event, errors } = normalize('CSV', raw);
    const key = event.phone ?? event.email ?? '';
    const inFile = key && seen.has(key);
    if (key) seen.add(key);
    const matches = errors.length ? [] : findMatches(d, event.phone, event.email);
    return {
      row: i + 2,
      fullName: event.fullName,
      phone: event.phone,
      email: event.email,
      city: event.city,
      errors: inFile ? [...errors, 'Duplicate row within file'] : errors,
      duplicateOf: matches[0]?.leadNo ?? null,
      outcome: errors.length || inFile ? 'REJECTED' : matches.length ? 'TOUCHPOINT' : 'CREATE',
    };
  });
  if (body.dryRun) return void res.json({ preview, summary: summarize(preview) });
  const hash = (r: unknown) => crypto.createHash('sha1').update(JSON.stringify(r)).digest('hex').slice(0, 16);
  const results = body.rows.map((raw, i) => (preview[i].outcome === 'REJECTED' ? null : ingest('CSV', { ...raw, externalEventId: `csv-${hash(raw)}`, campaign: (raw.campaign as string) || 'CSV import' }, ctx)));
  res.json({ preview, summary: summarize(preview), created: results.filter((r) => r?.ingestionStatus === 'PROCESSED').length });
});
function summarize(p: { outcome: string }[]) {
  return { total: p.length, create: p.filter((x) => x.outcome === 'CREATE').length, touchpoint: p.filter((x) => x.outcome === 'TOUCHPOINT').length, rejected: p.filter((x) => x.outcome === 'REJECTED').length };
}

leadsRouter.post('/leads/bulk-assign', (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ leadIds: z.array(z.string()).min(1).max(200), ownerId: z.string(), reason: z.string().trim().min(3, 'Reason is required') }).parse(req.body);
  res.json(bulkAssign(ctx, body.leadIds, body.ownerId, body.reason));
});

leadsRouter.get('/leads/:id', (req, res) => {
  const ctx = ctxOf(req);
  const d = db();
  const lead = getLead(param(req, 'id'));
  requireLeadAccess(ctx, lead, 'leads', 'read');
  const perms = leadPermissions(ctx, lead);
  const order = d.orders.find((o) => o.leadId === lead.id);
  const ordersScope = scopeOf(ctx.role, 'orders', 'read');
  res.json({
    lead: { ...serializeLead(d, lead), slaBreached: slaBreached(d, lead), history: leadHistory(d, lead) },
    permissions: perms,
    transitions: STAGE_TRANSITIONS[lead.stage].map((to) => ({ to, missing: transitionRequirements(d, lead, to) })),
    touchpoints: d.touchpoints.filter((t) => t.leadId === lead.id).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)),
    assignmentHistory: d.assignmentHistory
      .filter((h) => h.leadId === lead.id)
      .sort((a, b) => b.assignedAt.localeCompare(a.assignedAt))
      .map((h) => ({ ...h, fromName: h.fromUserId ? userName(d, h.fromUserId) : null, toName: h.toUserId ? userName(d, h.toUserId) : 'Unassigned', actorName: h.actorId ? userName(d, h.actorId) : 'System' })),
    followUps: can(ctx, 'activities', 'read') ? d.followUps.filter((f) => f.leadId === lead.id).sort((a, b) => b.dueAt.localeCompare(a.dueAt)).map((f) => ({ ...f, assigneeName: userName(d, f.assigneeId) })) : [],
    surveys: d.surveys.filter((s) => s.leadId === lead.id).map((s) => ({ ...s, surveyorName: s.surveyorId ? userName(d, s.surveyorId) : null })),
    documents: can(ctx, 'documents', 'read') && leadInScope(d, ctx, lead, scopeOf(ctx.role, 'documents', 'read')) ? listDocuments(ctx, lead.id) : [],
    quotations: leadInScope(d, ctx, lead, scopeOf(ctx.role, 'quotations', 'read')) ? d.quotations.filter((q) => q.leadId === lead.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : [],
    order: order && leadInScope(d, ctx, lead, ordersScope) ? orderView(d, order) : null,
    assignable: perms.assign ? assignableEmployees(ctx, lead) : [],
    parentLead: lead.parentLeadId ? { id: lead.parentLeadId, leadNo: d.leads.find((l) => l.id === lead.parentLeadId)?.leadNo } : null,
    requiredDocs: d.settings.documents.requiredForOrder,
  });
});

leadsRouter.patch('/leads/:id', (req, res) => {
  const ctx = ctxOf(req);
  const body = z
    .object({
      version: z.number().int(),
      fullName: z.string().trim().min(2).max(80).optional(),
      phone: z.string().max(20).nullable().optional(),
      email: z.string().max(120).nullable().optional(),
      city: z.string().max(60).optional(),
      postalCode: z.string().max(10).optional(),
      address: z.string().max(300).optional(),
      requirementKw: z.number().min(0).max(1000).nullable().optional(),
      systemInterestKw: z.number().min(0).max(1000).nullable().optional(),
      estimatedBudgetPaise: z.number().int().min(0).nullable().optional(),
      message: z.string().max(1000).optional(),
    })
    .parse(req.body);
  const { version, ...patch } = body;
  const lead = updateLead(ctx, param(req, 'id'), patch, version);
  res.json(serializeLead(db(), lead));
});

leadsRouter.delete('/leads/:id', (req, res) => {
  const body = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body ?? {});
  res.json(deleteLead(ctxOf(req), param(req, 'id'), body.reason));
});

leadsRouter.post('/leads/:id/assign', (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ ownerId: z.string().nullable().optional(), auto: z.boolean().optional(), reason: z.string().max(300).optional() }).parse(req.body);
  const r = assignLead(ctx, param(req, 'id'), body);
  res.json({ ...r, lead: serializeLead(db(), r.lead) });
});

leadsRouter.post('/leads/:id/transition', (req, res) => {
  const ctx = ctxOf(req);
  const body = z
    .object({
      to: z.enum(LEAD_STAGES),
      note: z.string().max(1000).optional(),
      lostReason: z.string().max(100).optional(),
      nextFollowUpAt: z.string().optional(),
      correction: z.boolean().optional(),
      version: z.number().int().optional(),
    })
    .parse(req.body);
  const lead = transitionLead(ctx, param(req, 'id'), body);
  res.json(serializeLead(db(), lead));
});

leadsRouter.post('/leads/:id/activities', (req, res) => {
  const ctx = ctxOf(req);
  const body = z
    .object({
      type: z.enum(['CALL', 'NOTE']),
      outcome: z.enum(CALL_OUTCOMES).optional(),
      durationSec: z.number().int().min(0).max(36000).optional(),
      notes: z.string().max(2000).optional(),
      at: z.string().optional(),
      nextFollowUp: z.object({ title: z.string().max(120).optional(), dueAt: z.string() }).nullable().optional(),
      completeFollowUpId: z.string().optional(),
    })
    .parse(req.body);
  const r = logActivity(ctx, param(req, 'id'), body);
  res.status(201).json({ activity: r.activity, followUp: r.followUp, lead: serializeLead(db(), r.lead) });
});

leadsRouter.get('/leads/:id/timeline', (req, res) => {
  const ctx = ctxOf(req);
  const lead = getLead(param(req, 'id'));
  requireLeadAccess(ctx, lead, 'leads', 'read');
  const d = db();
  const orderIds = new Set(d.orders.filter((o) => o.leadId === lead.id).map((o) => o.id));
  const items = d.activities
    .filter((a) => a.leadId === lead.id || (a.orderId && orderIds.has(a.orderId)))
    .sort((a, b) => b.at.localeCompare(a.at) || b.createdAt.localeCompare(a.createdAt))
    .map((a) => ({ ...a, actorName: a.actorId ? userName(d, a.actorId) : 'System' }));
  res.json({ items });
});

leadsRouter.post('/leads/:id/convert', (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ quotationId: z.string(), evidence: z.string().max(500) }).parse(req.body);
  const q = db().quotations.find((x) => x.id === body.quotationId && x.leadId === param(req, 'id'));
  if (!q) throw notFound('Quotation');
  res.json(quoteAction(ctx, q.id, 'accept', { evidence: body.evidence }));
});

leadsRouter.post('/leads/:id/opportunity', (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ note: z.string().trim().min(3).max(500) }).parse(req.body);
  res.status(201).json(createLinkedOpportunity(ctx, param(req, 'id'), body.note));
});

leadsRouter.post('/leads/:id/survey-waiver', (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
  res.json(serializeLead(db(), waiveSurvey(ctx, param(req, 'id'), body.reason)));
});

// ---------------- Follow-ups ----------------

leadsRouter.get('/follow-ups', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'activities', 'read');
  const d = db();
  const inScope = leadFilter(ctx, 'activities', 'read');
  const leads = new Map(d.leads.filter(inScope).map((l) => [l.id, l]));
  const tab = qs(req, 'tab') ?? 'today';
  const assignee = qs(req, 'assigneeId');
  const now = new Date();
  const today = istDate(now);
  let rows = d.followUps.filter((f) => leads.has(f.leadId));
  if (assignee === 'me') rows = rows.filter((f) => f.assigneeId === ctx.user.id);
  else if (assignee) rows = rows.filter((f) => f.assigneeId === assignee);
  const counts = {
    overdue: rows.filter((f) => f.status === 'PENDING' && new Date(f.dueAt) < now).length,
    today: rows.filter((f) => f.status === 'PENDING' && istDate(f.dueAt) === today && new Date(f.dueAt) >= now).length,
    upcoming: rows.filter((f) => f.status === 'PENDING' && istDate(f.dueAt) > today).length,
    completed: rows.filter((f) => f.status !== 'PENDING').length,
  };
  if (tab === 'overdue') rows = rows.filter((f) => f.status === 'PENDING' && new Date(f.dueAt) < now);
  else if (tab === 'today') rows = rows.filter((f) => f.status === 'PENDING' && istDate(f.dueAt) === today && new Date(f.dueAt) >= now);
  else if (tab === 'upcoming') rows = rows.filter((f) => f.status === 'PENDING' && istDate(f.dueAt) > today);
  else rows = rows.filter((f) => f.status !== 'PENDING');
  rows.sort((a, b) => (tab === 'completed' ? b.updatedAt.localeCompare(a.updatedAt) : a.dueAt.localeCompare(b.dueAt)));
  res.json({
    counts,
    items: rows.slice(0, 200).map((f) => {
      const l = leads.get(f.leadId)!;
      return { ...f, assigneeName: userName(d, f.assigneeId), lead: { id: l.id, leadNo: l.leadNo, fullName: l.fullName, phone: l.phone, stage: l.stage, city: l.city } };
    }),
  });
});

leadsRouter.post('/follow-ups', (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ leadId: z.string(), title: z.string().trim().min(2).max(120), dueAt: z.string(), notes: z.string().max(1000).default('') }).parse(req.body);
  const fu = tx((d) => {
    const lead = d.leads.find((l) => l.id === body.leadId);
    if (!lead) throw notFound('Lead');
    requireLeadAccess(ctx, lead, 'activities', 'create');
    const f = addFollowUp(d, ctx, lead, body);
    touch(lead);
    return f;
  });
  res.status(201).json(fu);
});

leadsRouter.patch('/follow-ups/:id', (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ status: z.enum(['PENDING', 'COMPLETED', 'CANCELLED']).optional(), dueAt: z.string().optional(), notes: z.string().max(1000).optional() }).parse(req.body);
  res.json(updateFollowUp(ctx, param(req, 'id'), body));
});

// ---------------- Integrations ----------------

const FIRST = ['Aarav', 'Vivaan', 'Ishita', 'Kabir', 'Ananya', 'Reyansh', 'Diya', 'Arjun', 'Meera', 'Advait', 'Saanvi', 'Ved', 'Kiara', 'Ayaan', 'Tara', 'Nikhil', 'Pooja', 'Rahul', 'Sneha', 'Manish'];
const LAST = ['Demo-Sharma', 'Demo-Verma', 'Demo-Srivastava', 'Demo-Mishra', 'Demo-Tiwari', 'Demo-Pandey', 'Demo-Gupta', 'Demo-Agarwal', 'Demo-Saxena', 'Demo-Yadav'];
const CITIES = ['Lucknow', 'Lucknow', 'Lucknow', 'Kanpur', 'Barabanki', 'Unnao', 'Kanpur'];
const CAMPAIGNS: Record<string, string[]> = {
  META: ['Rooftop demo — Diwali', 'PM Surya Ghar awareness (demo)', 'Lookalike homeowners'],
  GOOGLE: ['Search: rooftop solar Lucknow', 'Search: solar panel price', 'Performance Max demo'],
  JUSTDIAL: ['Justdial listing enquiry'],
  MANUAL: ['Walk-in / referral'],
};
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

leadsRouter.get('/integrations', (req, res) => {
  authorize(ctxOf(req), 'integrations', 'read');
  const d = db();
  const items = d.integrations.map((cfg) => {
    const evs = d.ingestionEvents.filter((e) => e.source === cfg.source);
    const last = evs.reduce<(typeof evs)[number] | null>((a, e) => (!a || e.createdAt > a.createdAt ? e : a), null);
    return {
      ...cfg,
      label: SOURCE_LABELS[cfg.source as LeadSource],
      counts: {
        total: evs.length,
        processed: evs.filter((e) => e.status === 'PROCESSED').length,
        duplicate: evs.filter((e) => e.status === 'DUPLICATE').length + evs.reduce((a, e) => a + (e.deliveryCount - 1), 0),
        review: evs.filter((e) => e.reviewState === 'OPEN').length,
        failed: evs.filter((e) => e.status === 'FAILED').length,
      },
      success: evs.filter((e) => e.status === 'PROCESSED' || e.status === 'DUPLICATE').length,
      failure: evs.filter((e) => e.status === 'FAILED' || e.status === 'NEEDS_REVIEW').length,
      lastEventAt: last?.updatedAt ?? null,
      lastEventStatus: last?.status ?? null,
    };
  });
  res.json({ items, webhooksEnabled: config.webhooksEnabled, openReview: d.ingestionEvents.filter((e) => e.reviewState === 'OPEN').length });
});

leadsRouter.patch('/integrations/:source', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'integrations', 'simulate');
  const body = z.object({ enabled: z.boolean().optional(), simulateOutage: z.boolean().optional() }).parse(req.body);
  const cfg = tx((d) => {
    const c = d.integrations.find((x) => x.source === param(req, 'source'));
    if (!c) throw notFound('Integration');
    const before = { ...c };
    Object.assign(c, body);
    audit(d, ctx, 'integration.update', 'Integration', c.source, before, c);
    return c;
  });
  res.json(cfg);
});

leadsRouter.post('/integrations/:source/test-event', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'integrations', 'simulate');
  const source = param(req, 'source') as LeadSource;
  if (!(INTEGRATION_SOURCES as readonly string[]).includes(source)) throw notFound('Integration');
  const body = z.object({ kind: z.enum(['new', 'replay', 'duplicate', 'invalid']).default('new'), payload: z.record(z.unknown()).optional() }).parse(req.body ?? {});
  const d = db();
  const cfg = d.integrations.find((c) => c.source === source)!;
  if (!cfg.enabled) throw new AppError(409, 'SOURCE_DISABLED', `${SOURCE_LABELS[source]} is disabled in Integration settings`);
  let payload: Record<string, unknown>;
  if (body.kind === 'replay') {
    const last = [...d.ingestionEvents].reverse().find((e) => e.source === source);
    if (!last) throw badRequest('No previous event from this source to replay');
    payload = { ...last.originalInput, externalEventId: last.externalEventId };
  } else if (body.kind === 'duplicate') {
    const target = [...d.leads].reverse().find((l) => l.source !== source && l.phone && OPEN_STAGES.includes(l.stage));
    if (!target) throw badRequest('No existing open lead from another source to duplicate');
    payload = { externalEventId: `${source.toLowerCase()}-demo-${crypto.randomUUID().slice(0, 8)}`, fullName: target.fullName, phone: target.phone!.replace('+91', '0'), city: target.city, campaign: pick(CAMPAIGNS[source]), systemInterestKw: target.systemInterestKw ?? 3 };
  } else if (body.kind === 'invalid') {
    payload = { externalEventId: `${source.toLowerCase()}-demo-${crypto.randomUUID().slice(0, 8)}`, fullName: `${pick(FIRST)} ${pick(LAST)}`, phone: '12345', email: 'not-an-email', city: pick(CITIES), campaign: pick(CAMPAIGNS[source]) };
  } else {
    const n = tx((dd) => (dd.counters.testPhone = (dd.counters.testPhone ?? 0) + 1));
    const first = pick(FIRST);
    payload = {
      externalEventId: `${source.toLowerCase()}-demo-${String(n).padStart(4, '0')}-${crypto.randomUUID().slice(0, 4)}`,
      externalLeadId: `${source.toLowerCase()}-lead-${n}`,
      fullName: `${first} ${pick(LAST)}`,
      phone: `+9190001${String(n).padStart(5, '0')}`,
      email: Math.random() > 0.4 ? `${first.toLowerCase()}.${n}@example.com` : undefined,
      city: pick(CITIES),
      postalCode: '2260' + String(10 + (n % 80)),
      campaign: pick(CAMPAIGNS[source]),
      adGroup: source === 'GOOGLE' ? 'Rooftop - exact' : undefined,
      systemInterestKw: pick([2, 3, 3, 3, 5, 5, 7.5, 10]),
      message: pick(['Want rooftop solar for home', 'Monthly bill is high, interested in solar', 'Need quote for 3 kW', 'Is subsidy available?', '']),
      consentStatus: 'GRANTED',
    };
  }
  if (body.payload) Object.assign(payload, body.payload);
  const result = ingest(source, payload, ctx, { simulateOutage: cfg.simulateOutage });
  const after = db();
  res.json({
    ...result,
    payload,
    leadNo: after.leads.find((l) => l.id === result.leadId)?.leadNo ?? null,
    assignedEmployeeName: result.assignedEmployeeId ? userName(after, result.assignedEmployeeId) : null,
  });
});

leadsRouter.get('/integration-events', (req, res) => {
  authorize(ctxOf(req), 'integrations', 'read');
  const d = db();
  let rows = [...d.ingestionEvents];
  const source = qs(req, 'source');
  const status = qs(req, 'status');
  if (source) rows = rows.filter((e) => e.source === source);
  if (status) rows = rows.filter((e) => e.status === status);
  if (qs(req, 'review') === 'open') rows = rows.filter((e) => e.reviewState === 'OPEN');
  rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const page = paginate(rows, qnum(req, 'page', 1), qnum(req, 'pageSize', 25));
  res.json({
    ...page,
    items: page.items.map((e) => ({
      ...e,
      leadNo: d.leads.find((l) => l.id === e.leadId)?.leadNo ?? null,
      assignedEmployeeName: e.assignedEmployeeId ? userName(d, e.assignedEmployeeId) : null,
      candidates: e.candidateLeadIds.map((id) => {
        const l = d.leads.find((x) => x.id === id);
        return { id, leadNo: l?.leadNo, fullName: l?.fullName, stage: l?.stage };
      }),
    })),
  });
});

leadsRouter.post('/integration-events/:id/resolve', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'integrations', 'review');
  const body = z.object({ action: z.enum(['create', 'attach', 'dismiss']), fields: z.record(z.unknown()).optional(), leadId: z.string().optional(), reason: z.string().max(300).optional() }).parse(req.body);
  res.json(resolveEvent(ctx, param(req, 'id'), body));
});

/** Production adapter entry point. Disabled unless WEBHOOKS_ENABLED=true and a shared secret is configured. */
webhookRouter.post('/webhooks/:source', (req, res) => {
  const source = param(req, 'source').toUpperCase();
  if (!config.webhooksEnabled || !config.webhookSecret) throw new AppError(503, 'WEBHOOKS_DISABLED', 'Live webhooks are disabled in this POC. Use the Integration test buttons.');
  if (!(LEAD_SOURCES as readonly string[]).includes(source)) throw notFound('Source');
  const given = Buffer.from(String(req.headers['x-webhook-secret'] ?? ''));
  const expected = Buffer.from(config.webhookSecret);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new AppError(401, 'BAD_SIGNATURE', 'Invalid webhook signature');
  res.json(ingest(source as LeadSource, req.body ?? {}, null));
});

// ---------------- Surveys ----------------

leadsRouter.get('/surveys', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'surveys', 'read');
  const d = db();
  const inScope = leadFilter(ctx, 'surveys', 'read');
  const status = qs(req, 'status');
  let rows = d.surveys.filter((s) => {
    const l = d.leads.find((x) => x.id === s.leadId);
    return l && inScope(l);
  });
  if (status) rows = rows.filter((s) => s.status === status);
  if (qs(req, 'mine') === 'true') rows = rows.filter((s) => s.surveyorId === ctx.user.id);
  rows.sort((a, b) => (b.appointmentAt ?? b.createdAt).localeCompare(a.appointmentAt ?? a.createdAt));
  res.json({
    items: rows.map((s) => {
      const l = d.leads.find((x) => x.id === s.leadId)!;
      return { ...s, surveyorName: s.surveyorId ? userName(d, s.surveyorId) : null, lead: { id: l.id, leadNo: l.leadNo, fullName: l.fullName, city: l.city, phone: l.phone, ownerName: userName(d, l.ownerId) } };
    }),
  });
});

leadsRouter.post('/surveys', (req, res) => {
  const ctx = ctxOf(req);
  const body = z.object({ leadId: z.string(), surveyorId: z.string().nullable().optional(), appointmentAt: z.string().nullable().optional(), address: z.string().max(300).optional() }).parse(req.body);
  res.status(201).json(createSurvey(ctx, body));
});

leadsRouter.patch('/surveys/:id', (req, res) => {
  const ctx = ctxOf(req);
  const body = z
    .object({
      surveyorId: z.string().nullable().optional(),
      appointmentAt: z.string().nullable().optional(),
      address: z.string().max(300).optional(),
      roofType: z.string().max(40).optional(),
      usableAreaSqft: z.number().min(0).max(100000).nullable().optional(),
      shading: z.string().max(20).optional(),
      monthlyUnits: z.number().min(0).max(100000).nullable().optional(),
      billAmountPaise: z.number().int().min(0).nullable().optional(),
      proposedKw: z.number().min(0).max(1000).nullable().optional(),
      feasibility: z.enum(['FEASIBLE', 'FEASIBLE_WITH_CHANGES', 'NOT_FEASIBLE']).nullable().optional(),
      photosNote: z.string().max(500).optional(),
      notes: z.string().max(2000).optional(),
      status: z.enum(['PLANNED', 'COMPLETED']).optional(),
    })
    .parse(req.body);
  res.json(updateSurvey(ctx, param(req, 'id'), body));
});

// ---------------- Customers ----------------

leadsRouter.get('/customers', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'leads', 'read');
  const d = db();
  const inScope = leadFilter(ctx, 'leads', 'read');
  const visibleLeads = d.leads.filter(inScope);
  const q = qs(req, 'q')?.toLowerCase();
  let rows = d.customers.filter((c) => visibleLeads.some((l) => l.customerId === c.id));
  if (q) rows = rows.filter((c) => `${c.name} ${c.phone} ${c.email} ${c.customerNo} ${c.city}`.toLowerCase().includes(q));
  res.json({
    items: rows
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((c) => {
        const orders = d.orders.filter((o) => o.customerId === c.id);
        return { ...c, orderCount: orders.length, totalPaise: orders.filter((o) => o.status !== 'CANCELLED').reduce((a, o) => a + o.totalPaise, 0), openOrders: orders.filter((o) => o.status === 'OPEN').length };
      }),
  });
});

leadsRouter.get('/customers/:id', (req, res) => {
  const ctx = ctxOf(req);
  const d = db();
  const c = d.customers.find((x) => x.id === param(req, 'id'));
  if (!c) throw notFound('Customer');
  const leads = d.leads.filter((l) => l.customerId === c.id);
  const inScope = leadFilter(ctx, 'leads', 'read');
  if (!leads.some(inScope)) throw new AppError(403, 'FORBIDDEN', 'This customer is not linked to your records');
  const orders = d.orders.filter((o) => o.customerId === c.id);
  const invoices = d.invoices.filter((i) => orders.some((o) => o.id === i.orderId));
  const canFinance = can(ctx, 'invoices', 'read');
  res.json({
    customer: c,
    leads: leads.filter(inScope).map((l) => serializeLead(d, l)),
    orders: orders.map((o) => orderView(d, o)),
    invoices: canFinance ? invoices.map((i) => ({ id: i.id, invoiceNo: i.invoiceNo, status: i.status, totalPaise: i.totalPaise, issuedAt: i.issuedAt })) : [],
    payments: canFinance ? d.payments.filter((p) => invoices.some((i) => i.id === p.invoiceId)).map((p) => ({ id: p.id, paymentNo: p.paymentNo, amountPaise: p.amountPaise, status: p.status, paidOn: p.paidOn, method: p.method })) : [],
    documents: leads.filter(inScope).flatMap((l) => (can(ctx, 'documents', 'read') && leadInScope(d, ctx, l, scopeOf(ctx.role, 'documents', 'read')) ? listDocuments(ctx, l.id) : [])),
    warranties: d.warranties.filter((w) => orders.some((o) => o.id === w.orderId)),
  });
});
