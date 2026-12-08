import { CALL_OUTCOME_LABELS, CONTACT_OUTCOMES, STAGE_LABELS, STAGE_TRANSITIONS, type CallOutcome, type LeadStage } from '@solar/shared';
import { db, tx } from '../db/store.js';
import type { DB, FollowUp, Lead } from '../db/types.js';
import { badRequest, conflict, forbidden, illegal, notFound } from '../lib/errors.js';
import { nowIso } from '../lib/time.js';
import { normalizeEmail, normalizeIndianPhone, stamp, touch } from '../lib/util.js';
import { applyAssignment, autoAssign, eligibility, isSalesUser } from './assignment.js';
import { addActivity, audit, can, leadInScope, notify, requireLeadAccess, scopeOf, teamMemberIds, userName, type Ctx } from './core.js';
import { createLeadFromEvent } from './ingestion.js';

export const STAGE_RANK: Partial<Record<LeadStage, number>> = { NEW: 0, CONTACTED: 1, QUALIFIED: 2, SURVEY: 3, QUOTATION_SENT: 4, NEGOTIATION: 5, WON: 6 };

export function getLead(id: string): Lead {
  const lead = db().leads.find((l) => l.id === id);
  if (!lead) throw notFound('Lead');
  return lead;
}

/** Internal stage setter used by both manual transitions and automatic workflow steps. */
export function setStage(d: DB, lead: Lead, to: LeadStage, ctx: Ctx | null, note = '', kind: 'auto' | 'manual' | 'correction' = 'auto') {
  if (lead.stage === to) return;
  const from = lead.stage;
  lead.stage = to;
  lead.furthestRank = Math.max(lead.furthestRank ?? 0, STAGE_RANK[to] ?? 0);
  lead.version++;
  touch(lead);
  addActivity(d, {
    leadId: lead.id,
    actorId: ctx?.user.id ?? null,
    type: 'STAGE_CHANGE',
    title: `Stage: ${STAGE_LABELS[from]} → ${STAGE_LABELS[to]}${kind === 'correction' ? ' (manager correction)' : ''}`,
    notes: note,
  });
  audit(d, ctx, kind === 'correction' ? 'lead.stage_correction' : 'lead.stage_change', 'Lead', lead.id, { stage: from }, { stage: to }, note);
}

export interface TransitionInput {
  to: LeadStage;
  note?: string;
  lostReason?: string;
  nextFollowUpAt?: string;
  correction?: boolean;
  version?: number;
}

export function transitionRequirements(d: DB, lead: Lead, to: LeadStage): string[] {
  const missing: string[] = [];
  if (to === 'QUALIFIED') {
    if (!lead.address) missing.push('Site address');
    if (!lead.requirementKw) missing.push('Requirement (kW)');
    if (!lead.estimatedBudgetPaise) missing.push('Estimated budget');
  }
  if (to === 'SURVEY' && !lead.surveyWaived && !d.surveys.some((s) => s.leadId === lead.id)) missing.push('A planned site survey (or a manager waiver)');
  if (to === 'QUOTATION_SENT' && !d.quotations.some((q) => q.leadId === lead.id && q.status === 'SENT')) missing.push('A quotation marked as sent');
  return missing;
}

export function transitionLead(ctx: Ctx, leadId: string, input: TransitionInput) {
  return tx((d) => {
    const lead = d.leads.find((l) => l.id === leadId);
    if (!lead) throw notFound('Lead');
    requireLeadAccess(ctx, lead, 'leads', 'update');
    if (input.version !== undefined && input.version !== lead.version) throw conflict('This lead was changed by someone else. Refresh and try again.', 'VERSION_CONFLICT');
    const to = input.to;
    if (to === 'WON') throw illegal('A lead becomes WON only by accepting a quotation (atomic conversion).');
    if (to === lead.stage) throw illegal(`Lead is already ${STAGE_LABELS[to]}`);
    if (input.correction) {
      if (scopeOf(ctx.role, 'leads', 'assign') === 'none') throw forbidden('Only managers can make stage corrections');
      if (!input.note?.trim()) throw badRequest('A reason is required for a stage correction', { note: 'Required' });
      if (lead.stage === 'WON') throw illegal('WON leads have an order; cancel the order instead of correcting the stage.');
    } else {
      if (!STAGE_TRANSITIONS[lead.stage].includes(to))
        throw illegal(`Cannot move from ${STAGE_LABELS[lead.stage]} to ${STAGE_LABELS[to]}. Allowed: ${STAGE_TRANSITIONS[lead.stage].map((s) => STAGE_LABELS[s]).join(', ') || 'none'}.`);
      const missing = transitionRequirements(d, lead, to);
      if (missing.length) throw illegal(`Before moving to ${STAGE_LABELS[to]}, record: ${missing.join(', ')}.`, 'REQUIREMENTS_MISSING');
    }
    if (to === 'LOST') {
      if (!input.lostReason) throw badRequest('Lost reason is required', { lostReason: 'Required' });
      if (!input.note?.trim()) throw badRequest('A note is required when marking a lead lost', { note: 'Required' });
      lead.lostReason = input.lostReason;
      lead.lostNote = input.note;
      for (const f of d.followUps) if (f.leadId === lead.id && f.status === 'PENDING') f.status = 'CANCELLED';
    }
    if (to === 'NURTURE' || to === 'NEGOTIATION') {
      if (!input.nextFollowUpAt) throw badRequest('Next follow-up date is required', { nextFollowUpAt: 'Required' });
      addFollowUp(d, ctx, lead, { title: to === 'NURTURE' ? 'Nurture check-in' : 'Negotiation follow-up', dueAt: input.nextFollowUpAt, notes: input.note ?? '' });
    }
    setStage(d, lead, to, ctx, input.note ?? '', input.correction ? 'correction' : 'manual');
    return lead;
  });
}

export function addFollowUp(d: DB, ctx: Ctx | null, lead: Lead, f: { title: string; dueAt: string; notes?: string; assigneeId?: string | null }): FollowUp {
  const due = new Date(f.dueAt);
  if (Number.isNaN(due.getTime())) throw badRequest('Invalid follow-up date', { dueAt: 'Invalid date' });
  const fu: FollowUp = stamp({
    leadId: lead.id,
    assigneeId: f.assigneeId ?? lead.ownerId ?? ctx?.user.id ?? null,
    title: f.title || 'Follow-up call',
    notes: f.notes ?? '',
    dueAt: due.toISOString(),
    status: 'PENDING' as const,
    completedAt: null,
    createdById: ctx?.user.id ?? null,
  });
  d.followUps.push(fu);
  addActivity(d, { leadId: lead.id, actorId: ctx?.user.id ?? null, type: 'FOLLOW_UP', title: `Follow-up scheduled: ${fu.title}`, notes: `Due ${fu.dueAt}` });
  return fu;
}

export interface ActivityInput {
  type: 'CALL' | 'NOTE';
  outcome?: CallOutcome;
  durationSec?: number;
  notes?: string;
  at?: string;
  nextFollowUp?: { title?: string; dueAt: string } | null;
  completeFollowUpId?: string;
}

export function logActivity(ctx: Ctx, leadId: string, input: ActivityInput) {
  return tx((d) => {
    const lead = d.leads.find((l) => l.id === leadId);
    if (!lead) throw notFound('Lead');
    requireLeadAccess(ctx, lead, 'activities', 'create');
    if (input.type === 'CALL' && !input.outcome) throw badRequest('Call outcome is required', { outcome: 'Required' });
    const at = input.at ? new Date(input.at).toISOString() : nowIso();
    const act = addActivity(d, {
      leadId: lead.id,
      actorId: ctx.user.id,
      type: input.type,
      title: input.type === 'CALL' ? `Call · ${CALL_OUTCOME_LABELS[input.outcome!]}` : 'Note added',
      notes: input.notes ?? '',
      outcome: input.outcome ?? null,
      durationSec: input.durationSec ?? null,
      at,
    });
    if (input.type === 'CALL') {
      if (!lead.firstContactAt) {
        lead.firstContactAt = at;
        audit(d, ctx, 'lead.first_contact', 'Lead', lead.id, null, { firstContactAt: at });
      }
      if (lead.stage === 'NEW' && CONTACT_OUTCOMES.includes(input.outcome!)) setStage(d, lead, 'CONTACTED', ctx, 'First successful contact logged');
      touch(lead);
    }
    if (input.completeFollowUpId) {
      const fu = d.followUps.find((f) => f.id === input.completeFollowUpId && f.leadId === lead.id);
      if (fu && fu.status === 'PENDING') {
        fu.status = 'COMPLETED';
        fu.completedAt = nowIso();
        touch(fu);
      }
    }
    let followUp: FollowUp | null = null;
    if (input.nextFollowUp?.dueAt) followUp = addFollowUp(d, ctx, lead, { title: input.nextFollowUp.title || 'Follow-up call', dueAt: input.nextFollowUp.dueAt });
    return { activity: act, followUp, lead };
  });
}

export interface LeadPatch {
  fullName?: string;
  phone?: string | null;
  email?: string | null;
  city?: string;
  postalCode?: string;
  address?: string;
  requirementKw?: number | null;
  systemInterestKw?: number | null;
  estimatedBudgetPaise?: number | null;
  message?: string;
}

export function updateLead(ctx: Ctx, leadId: string, patch: LeadPatch, version: number) {
  return tx((d) => {
    const lead = d.leads.find((l) => l.id === leadId);
    if (!lead) throw notFound('Lead');
    requireLeadAccess(ctx, lead, 'leads', 'update');
    if (version !== lead.version) throw conflict('This lead was changed by someone else. Refresh and try again.', 'VERSION_CONFLICT');
    const before = { ...lead };
    const fieldErrors: Record<string, string> = {};
    if (patch.phone !== undefined) {
      const p = patch.phone ? normalizeIndianPhone(patch.phone) : null;
      if (patch.phone && !p) fieldErrors.phone = 'Enter a valid Indian mobile number';
      else lead.phone = p;
    }
    if (patch.email !== undefined) {
      const e = patch.email ? normalizeEmail(patch.email) : null;
      if (patch.email && !e) fieldErrors.email = 'Enter a valid email';
      else lead.email = e;
    }
    if (Object.keys(fieldErrors).length) throw badRequest('Please correct the highlighted fields', fieldErrors);
    if (!lead.phone && !lead.email) throw badRequest('A phone or email is required', { phone: 'Phone or email required' });
    for (const k of ['fullName', 'city', 'postalCode', 'address', 'message'] as const) if (patch[k] !== undefined) lead[k] = String(patch[k]).trim();
    for (const k of ['requirementKw', 'systemInterestKw', 'estimatedBudgetPaise'] as const) if (patch[k] !== undefined) lead[k] = patch[k] ?? null;
    lead.version++;
    touch(lead);
    const changed = Object.keys(patch).filter((k) => JSON.stringify((before as Record<string, unknown>)[k]) !== JSON.stringify((lead as unknown as Record<string, unknown>)[k]));
    if (changed.length) {
      addActivity(d, { leadId: lead.id, actorId: ctx.user.id, type: 'NOTE', title: 'Lead details updated', notes: `Changed: ${changed.join(', ')}` });
      audit(d, ctx, 'lead.update', 'Lead', lead.id, pick(before, changed), pick(lead, changed));
    }
    return lead;
  });
}

function pick(o: object, keys: string[]) {
  const r: Record<string, unknown> = {};
  for (const k of keys) r[k] = (o as Record<string, unknown>)[k];
  return r;
}

export function assignLead(ctx: Ctx, leadId: string, input: { ownerId?: string | null; auto?: boolean; reason?: string }) {
  return tx((d) => {
    const lead = d.leads.find((l) => l.id === leadId);
    if (!lead) throw notFound('Lead');
    requireLeadAccess(ctx, lead, 'leads', 'assign');
    return assignInTx(d, ctx, lead, input);
  });
}

function assignInTx(d: DB, ctx: Ctx, lead: Lead, input: { ownerId?: string | null; auto?: boolean; reason?: string }) {
  if (lead.stage === 'WON' || lead.stage === 'LOST') throw illegal('Closed leads cannot be reassigned');
  if (input.auto) {
    if (lead.ownerId) throw conflict('Lead already has an owner');
    const owner = autoAssign(d, lead, ctx, 'Manager retry');
    return { lead, assignedEmployeeId: owner, assignmentStatus: owner ? 'ASSIGNED' : 'UNASSIGNED' };
  }
  const to = input.ownerId ?? null;
  if (to === lead.ownerId) throw conflict('Lead is already assigned to this employee');
  if (lead.ownerId && !input.reason?.trim()) throw badRequest('A reason is required to reassign', { reason: 'Required' });
  if (to) {
    const u = d.users.find((x) => x.id === to);
    if (!u || !u.active) throw badRequest('Employee is inactive or not found', { ownerId: 'Choose an active employee' });
    if (!isSalesUser(d, u)) throw badRequest('Leads can only be assigned to sales employees', { ownerId: 'Not a sales role' });
    if (scopeOf(ctx.role, 'leads', 'assign') === 'team' && !teamMemberIds(d, ctx.user.id).has(to)) throw forbidden('You can only assign within your team');
  }
  applyAssignment(d, lead, to, { mode: 'MANUAL', reason: input.reason?.trim() || 'Manual assignment', ctx });
  return { lead, assignedEmployeeId: to, assignmentStatus: to ? 'ASSIGNED' : 'UNASSIGNED' };
}

export function bulkAssign(ctx: Ctx, leadIds: string[], ownerId: string, reason: string) {
  return tx((d) => {
    const results = [];
    for (const id of leadIds) {
      const lead = d.leads.find((l) => l.id === id);
      if (!lead) throw notFound('Lead');
      requireLeadAccess(ctx, lead, 'leads', 'assign');
      if (lead.ownerId === ownerId) continue;
      results.push(assignInTx(d, ctx, lead, { ownerId, reason: reason || 'Bulk reassignment' }).lead.id);
    }
    return { updated: results.length };
  });
}

/** Existing WON customer with a new requirement: manager creates a linked new opportunity. */
export function createLinkedOpportunity(ctx: Ctx, leadId: string, note: string) {
  return tx((d) => {
    const parent = d.leads.find((l) => l.id === leadId);
    if (!parent) throw notFound('Lead');
    requireLeadAccess(ctx, parent, 'leads', 'assign');
    if (parent.stage !== 'WON') throw illegal('Linked opportunities are created from WON customers');
    const lead = createLeadFromEvent(
      d,
      {
        source: parent.source,
        externalEventId: `opportunity-${parent.id}-${Date.now()}`,
        externalLeadId: null,
        campaign: 'Existing customer — new requirement',
        adGroup: null,
        receivedAt: nowIso(),
        fullName: parent.fullName,
        phone: parent.phone,
        email: parent.email,
        city: parent.city,
        postalCode: parent.postalCode,
        systemInterestKw: null,
        message: note,
        consentStatus: parent.consentStatus,
        rawPayloadRef: null,
      },
      null,
      ctx,
      { parentLeadId: parent.id, customerId: parent.customerId, address: parent.address },
    );
    if (parent.ownerId && d.users.find((u) => u.id === parent.ownerId && u.active)) applyAssignment(d, lead, parent.ownerId, { mode: 'MANUAL', reason: 'Linked opportunity — same owner', ctx });
    else autoAssign(d, lead, ctx);
    addActivity(d, { leadId: parent.id, actorId: ctx.user.id, type: 'NOTE', title: `Linked opportunity ${lead.leadNo} created`, notes: note });
    return lead;
  });
}

// --------------- Follow-ups ---------------

export function updateFollowUp(ctx: Ctx, id: string, patch: { status?: 'COMPLETED' | 'CANCELLED' | 'PENDING'; dueAt?: string; notes?: string }) {
  return tx((d) => {
    const fu = d.followUps.find((f) => f.id === id);
    if (!fu) throw notFound('Follow-up');
    const lead = d.leads.find((l) => l.id === fu.leadId)!;
    requireLeadAccess(ctx, lead, 'activities', 'create');
    if (patch.dueAt) fu.dueAt = new Date(patch.dueAt).toISOString();
    if (patch.notes !== undefined) fu.notes = patch.notes;
    if (patch.status && patch.status !== fu.status) {
      fu.status = patch.status;
      fu.completedAt = patch.status === 'COMPLETED' ? nowIso() : null;
      addActivity(d, { leadId: lead.id, actorId: ctx.user.id, type: 'FOLLOW_UP', title: `Follow-up ${patch.status.toLowerCase()}: ${fu.title}`, notes: patch.notes ?? '' });
    }
    touch(fu);
    return fu;
  });
}

export function serializeLead(d: DB, l: Lead) {
  const pendingFu = d.followUps.filter((f) => f.leadId === l.id && f.status === 'PENDING').sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
  return {
    ...l,
    ownerName: l.ownerId ? userName(d, l.ownerId) : null,
    branchName: d.branches.find((b) => b.id === l.branchId)?.name ?? null,
    nextFollowUpAt: pendingFu?.dueAt ?? null,
    touchpointCount: d.touchpoints.filter((t) => t.leadId === l.id).length,
  };
}

export function leadPermissions(ctx: Ctx, l: Lead) {
  const d = db();
  const inScope = (res: string, act: string) => leadInScope(d, ctx, l, scopeOf(ctx.role, res, act));
  return {
    update: inScope('leads', 'update'),
    delete: inScope('leads', 'delete'),
    assign: inScope('leads', 'assign'),
    activity: inScope('activities', 'create'),
    survey: inScope('surveys', 'create'),
    surveyUpdate: inScope('surveys', 'update'),
    surveyWaive: inScope('surveys', 'waive'),
    upload: inScope('documents', 'upload'),
    review: inScope('documents', 'review'),
    quote: inScope('quotations', 'create'),
    quoteApprove: inScope('quotations', 'approve'),
    quoteSend: inScope('quotations', 'send'),
    quoteAccept: inScope('quotations', 'accept'),
    correction: can(ctx, 'leads', 'assign') && inScope('leads', 'assign'),
  };
}

export function assignableEmployees(ctx: Ctx, lead: Lead) {
  const d = db();
  const team = scopeOf(ctx.role, 'leads', 'assign') === 'team' ? teamMemberIds(d, ctx.user.id) : null;
  return eligibility(d, lead)
    .filter((e) => e.user.active && (!team || team.has(e.user.id)))
    .map((e) => ({ id: e.user.id, name: e.user.name, employeeCode: e.user.employeeCode, open: e.open, capacity: e.capacity, eligible: e.eligible, reason: e.reason }));
}

export function notifyFollowUpOwner(d: DB, fu: FollowUp, title: string, body: string, dedupKey: string) {
  notify(d, fu.assigneeId, { type: 'FOLLOWUP_OVERDUE', title, body, link: `/leads/${fu.leadId}`, dedupKey });
}

/** Commercial history that makes a lead permanent (empty = safe to delete). */
export function leadHistory(d: DB, lead: Lead): string[] {
  const id = lead.id;
  return [
    d.quotations.some((q) => q.leadId === id) && 'quotations',
    d.orders.some((o) => o.leadId === id) && 'an order',
    d.documents.some((x) => x.leadId === id) && 'documents',
    d.surveys.some((x) => x.leadId === id) && 'a site survey',
    !!lead.customerId && 'a customer record',
  ].filter((x): x is string => !!x);
}

/**
 * Permanently delete a lead that never progressed (spam, test or duplicate enquiries).
 * Anything with commercial history (quotation, order, document, survey) is kept:
 * mark it Lost instead so the trail survives. The deletion itself is audited.
 */
export function deleteLead(ctx: Ctx, id: string, reason: string) {
  return tx((d) => {
    const lead = d.leads.find((l) => l.id === id);
    if (!lead) throw notFound('Lead');
    requireLeadAccess(ctx, lead, 'leads', 'delete');
    if (!reason?.trim()) throw badRequest('A reason is required to delete a lead', { reason: 'Required' });
    const blockers = leadHistory(d, lead);
    if (blockers.length) throw illegal(`This lead has ${blockers.join(', ')}. Mark it Lost instead so the history is kept.`, 'HAS_HISTORY');
    d.leads = d.leads.filter((l) => l.id !== id);
    d.activities = d.activities.filter((a) => a.leadId !== id);
    d.followUps = d.followUps.filter((f) => f.leadId !== id);
    d.touchpoints = d.touchpoints.filter((t) => t.leadId !== id);
    d.assignmentHistory = d.assignmentHistory.filter((a) => a.leadId !== id);
    d.notifications = d.notifications.filter((n) => !n.link.startsWith(`/leads/${id}`));
    for (const l of d.leads) if (l.parentLeadId === id) l.parentLeadId = null;
    // Keep the ingestion record (replay protection), detached from the deleted lead.
    for (const e of d.ingestionEvents) if (e.leadId === id) e.leadId = null;
    audit(d, ctx, 'lead.delete', 'Lead', id, { leadNo: lead.leadNo, source: lead.source, stage: lead.stage, ownerId: lead.ownerId }, null, reason);
    return { deleted: lead.leadNo };
  });
}
