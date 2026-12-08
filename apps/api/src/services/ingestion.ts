import { SOURCE_LABELS, type LeadSource } from '@solar/shared';
import { tx } from '../db/store.js';
import type { DB, IngestionEvent, Lead, NormalizedLeadEvent } from '../db/types.js';
import { conflict, notFound } from '../lib/errors.js';
import { log } from '../lib/log.js';
import { nowIso } from '../lib/time.js';
import { nextNumber, normalizeEmail, normalizeIndianPhone, stamp, touch, uid } from '../lib/util.js';
import { applyAssignment, autoAssign } from './assignment.js';
import { addActivity, audit, escalationRecipients, notify, type Ctx } from './core.js';

export interface IngestResult {
  eventId: string;
  leadId: string | null;
  ingestionStatus: IngestionEvent['status'] | 'DUPLICATE_DELIVERY';
  assignedEmployeeId: string | null;
  assignmentStatus: IngestionEvent['assignmentStatus'];
  message: string;
  correlationId: string;
}

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v)).trim();

export function branchForCity(d: DB, city: string): string | null {
  const c = city.trim().toLowerCase();
  return d.branches.find((b) => b.cities.some((x) => x.toLowerCase() === c))?.id ?? d.branches[0]?.id ?? null;
}

/** Map raw input (any adapter) to the normalized contract and validate it. */
export function normalize(source: LeadSource, raw: Record<string, unknown>): { event: NormalizedLeadEvent; errors: string[] } {
  const errors: string[] = [];
  const fullName = str(raw.fullName ?? raw.full_name ?? raw.name).replace(/\s+/g, ' ');
  const rawPhone = str(raw.phone ?? raw.phone_number ?? raw.mobile);
  const rawEmail = str(raw.email);
  const phone = normalizeIndianPhone(rawPhone);
  const email = normalizeEmail(rawEmail);
  if (!fullName) errors.push('Name is required');
  if (rawPhone && !phone) errors.push(`Phone "${rawPhone}" is not a valid Indian mobile number`);
  if (rawEmail && !email) errors.push(`Email "${rawEmail}" is not valid`);
  if (!phone && !email) errors.push('A valid phone or email is required');
  const kw = Number(raw.systemInterestKw ?? raw.kw);
  const consent = str(raw.consentStatus).toUpperCase();
  return {
    errors,
    event: {
      source,
      externalEventId: str(raw.externalEventId) || `${source.toLowerCase()}-${uid()}`,
      externalLeadId: str(raw.externalLeadId) || null,
      campaign: str(raw.campaign) || (source === 'MANUAL' ? 'Walk-in / referral' : 'Unknown campaign'),
      adGroup: str(raw.adGroup) || null,
      receivedAt: nowIso(),
      fullName,
      phone,
      email,
      city: str(raw.city),
      postalCode: str(raw.postalCode ?? raw.pincode),
      systemInterestKw: Number.isFinite(kw) && kw > 0 ? kw : null,
      message: str(raw.message).slice(0, 1000),
      consentStatus: consent === 'GRANTED' || consent === 'DENIED' ? consent : source === 'MANUAL' ? 'GRANTED' : 'UNKNOWN',
      rawPayloadRef: str(raw.rawPayloadRef) || null,
    },
  };
}

/** Active-lead duplicate matching on normalized phone / email. LOST leads are not matched. */
export function findMatches(d: DB, phone: string | null, email: string | null): Lead[] {
  return d.leads.filter((l) => l.stage !== 'LOST' && ((phone && l.phone === phone) || (email && l.email === email)));
}

export function createLeadFromEvent(d: DB, ev: NormalizedLeadEvent, eventId: string | null, ctx: Ctx | null, extra: Partial<Lead> = {}): Lead {
  const lead: Lead = stamp({
    leadNo: nextNumber(d, 'lead', 'LD', 4),
    source: ev.source,
    campaign: ev.campaign,
    fullName: ev.fullName,
    phone: ev.phone,
    email: ev.email,
    city: ev.city,
    postalCode: ev.postalCode,
    address: '',
    systemInterestKw: ev.systemInterestKw,
    message: ev.message,
    consentStatus: ev.consentStatus,
    stage: 'NEW' as const,
    furthestRank: 0,
    ownerId: null,
    branchId: branchForCity(d, ev.city),
    assignedAt: null,
    firstContactAt: null,
    requirementKw: ev.systemInterestKw,
    estimatedBudgetPaise: null,
    lostReason: null,
    lostNote: null,
    needsRedistribution: false,
    surveyWaived: false,
    customerId: null,
    parentLeadId: null,
    wonAt: null,
    createdById: ctx?.user.id ?? null,
    version: 1,
    ...extra,
  });
  d.leads.push(lead);
  d.touchpoints.push({ id: uid(), leadId: lead.id, source: ev.source, campaign: ev.campaign, eventId, isOriginal: true, receivedAt: ev.receivedAt });
  addActivity(d, {
    leadId: lead.id,
    actorId: ctx?.user.id ?? null,
    type: 'SOURCE',
    title: `Lead captured from ${SOURCE_LABELS[ev.source]}`,
    notes: [ev.campaign && `Campaign: ${ev.campaign}`, ev.systemInterestKw && `Interest: ${ev.systemInterestKw} kW`, ev.message].filter(Boolean).join(' · '),
  });
  audit(d, ctx, 'lead.create', 'Lead', lead.id, null, { leadNo: lead.leadNo, source: lead.source });
  return lead;
}

/**
 * Single entry point for every source (Meta, Google, Justdial, manual form, CSV, webhook).
 * Idempotent on (source, externalEventId): a replay never creates a second lead or assignment.
 */
export function ingest(source: LeadSource, raw: Record<string, unknown>, ctx: Ctx | null, opts: { simulateOutage?: boolean; assignToUserId?: string | null } = {}): IngestResult {
  const correlationId = uid();
  return tx((d) => {
    const externalEventId = str(raw.externalEventId);
    if (externalEventId) {
      const prior = d.ingestionEvents.find((e) => e.source === source && e.externalEventId === externalEventId);
      if (prior) {
        prior.deliveryCount++;
        touch(prior);
        log.info('ingest.duplicate_delivery', { source, eventId: prior.id, correlationId });
        return {
          eventId: prior.id,
          leadId: prior.leadId,
          ingestionStatus: 'DUPLICATE_DELIVERY' as const,
          assignedEmployeeId: prior.assignedEmployeeId,
          assignmentStatus: prior.assignmentStatus,
          message: 'Event already received — acknowledged without creating a new lead or assignment.',
          correlationId: prior.correlationId,
        };
      }
    }
    const { event: norm, errors } = normalize(source, raw);
    const ev: IngestionEvent = stamp({
      source,
      externalEventId: norm.externalEventId,
      correlationId,
      status: 'RECEIVED' as const,
      leadId: null,
      normalized: norm,
      originalInput: raw,
      errorCode: null,
      errorMessage: null,
      candidateLeadIds: [],
      reviewState: null,
      reviewNote: null,
      deliveryCount: 1,
      attempts: 0,
      nextRetryAt: null,
      processedAt: null,
      assignedEmployeeId: null,
      assignmentStatus: null,
    });
    d.ingestionEvents.push(ev);

    if (opts.simulateOutage) {
      ev.status = 'FAILED';
      ev.errorCode = 'TRANSIENT_UPSTREAM';
      ev.errorMessage = 'Simulated provider outage — will retry with backoff';
      ev.attempts = 1;
      ev.nextRetryAt = new Date(Date.now() + 20_000).toISOString();
      return result(ev, 'Provider outage simulated. Event stored and queued for retry.');
    }
    return processEvent(d, ev, errors, ctx, opts.assignToUserId ?? null);
  });
}

function result(ev: IngestionEvent, message: string): IngestResult {
  return {
    eventId: ev.id,
    leadId: ev.leadId,
    ingestionStatus: ev.status,
    assignedEmployeeId: ev.assignedEmployeeId,
    assignmentStatus: ev.assignmentStatus,
    message,
    correlationId: ev.correlationId,
  };
}

function processEvent(d: DB, ev: IngestionEvent, errors: string[], ctx: Ctx | null, assignTo: string | null = null): IngestResult {
  const norm = ev.normalized!;
  ev.attempts++;
  ev.processedAt = nowIso();
  if (errors.length) {
    ev.status = 'NEEDS_REVIEW';
    ev.errorCode = 'INVALID_CONTACT';
    ev.errorMessage = errors.join('; ');
    ev.reviewState = 'OPEN';
    ev.assignmentStatus = 'NOT_APPLICABLE';
    for (const r of escalationRecipients(d))
      notify(d, r, { type: 'INGEST_REVIEW', title: 'Lead needs review', body: `${SOURCE_LABELS[ev.source]}: ${ev.errorMessage}`, link: '/integrations?tab=review', dedupKey: `review:${ev.id}` });
    return result(ev, 'Invalid contact details — sent to the review queue.');
  }
  const matches = findMatches(d, norm.phone, norm.email);
  if (matches.length > 1) {
    ev.status = 'NEEDS_REVIEW';
    ev.errorCode = 'MULTIPLE_MATCHES';
    ev.errorMessage = `Matches ${matches.length} existing leads (${matches.map((m) => m.leadNo).join(', ')})`;
    ev.candidateLeadIds = matches.map((m) => m.id);
    ev.reviewState = 'OPEN';
    ev.assignmentStatus = 'NOT_APPLICABLE';
    return result(ev, 'Matches multiple leads — sent to review.');
  }
  if (matches.length === 1) {
    const lead = matches[0];
    appendTouchpoint(d, lead, ev, ctx);
    ev.status = 'DUPLICATE';
    ev.leadId = lead.id;
    ev.assignedEmployeeId = lead.ownerId;
    ev.assignmentStatus = 'NOT_APPLICABLE';
    return result(ev, `Existing lead ${lead.leadNo} matched — source touchpoint appended, owner and stage unchanged.`);
  }
  const lead = createLeadFromEvent(d, norm, ev.id, ctx);
  let owner: string | null;
  if (assignTo) {
    applyAssignment(d, lead, assignTo, { mode: 'MANUAL', reason: 'Created by the sales executive', ctx });
    owner = assignTo;
  } else owner = autoAssign(d, lead, ctx);
  ev.status = 'PROCESSED';
  ev.leadId = lead.id;
  ev.assignedEmployeeId = owner;
  ev.assignmentStatus = owner ? 'ASSIGNED' : 'UNASSIGNED';
  log.info('ingest.processed', { source: ev.source, eventId: ev.id, leadId: lead.id, assigned: !!owner, correlationId: ev.correlationId });
  return result(ev, owner ? `Lead ${lead.leadNo} created and auto-assigned.` : `Lead ${lead.leadNo} created — no eligible employee, placed in unassigned queue.`);
}

function appendTouchpoint(d: DB, lead: Lead, ev: IngestionEvent, ctx: Ctx | null) {
  const norm = ev.normalized!;
  d.touchpoints.push({ id: uid(), leadId: lead.id, source: norm.source, campaign: norm.campaign, eventId: ev.id, isOriginal: false, receivedAt: norm.receivedAt });
  addActivity(d, {
    leadId: lead.id,
    actorId: ctx?.user.id ?? null,
    type: 'SOURCE',
    title: `Repeat enquiry via ${SOURCE_LABELS[norm.source]}`,
    notes: `Duplicate matched on ${lead.phone === norm.phone ? 'phone' : 'email'}. Original source (${SOURCE_LABELS[lead.source]}), owner and stage preserved.`,
  });
  if (lead.ownerId)
    notify(d, lead.ownerId, { type: 'LEAD_REPEAT', title: `Repeat enquiry: ${lead.fullName}`, body: `Came again via ${SOURCE_LABELS[norm.source]} — good time to follow up.`, link: `/leads/${lead.id}` });
  if (lead.stage === 'WON') {
    for (const r of escalationRecipients(d))
      notify(d, r, {
        type: 'CUSTOMER_REENQUIRY',
        title: `Existing customer enquired again: ${lead.fullName}`,
        body: 'Consider creating a linked new opportunity from the lead page.',
        link: `/leads/${lead.id}`,
        dedupKey: `reenquiry:${ev.id}`,
      });
  }
}

/** Bounded-backoff retry for FAILED (transient) events. Safe to call repeatedly. */
export function retryFailedEvents(outageSources: Set<string>): number {
  let n = 0;
  tx((d) => {
    const now = nowIso();
    for (const ev of d.ingestionEvents) {
      if (ev.status !== 'FAILED' || !ev.nextRetryAt || ev.nextRetryAt > now || ev.leadId) continue;
      if (outageSources.has(ev.source)) {
        if (ev.attempts >= 5) {
          ev.nextRetryAt = null;
          ev.reviewState = 'OPEN';
          ev.errorMessage = 'Retries exhausted — moved to review queue';
          continue;
        }
        ev.attempts++;
        ev.nextRetryAt = new Date(Date.now() + 20_000 * 2 ** (ev.attempts - 1)).toISOString();
        continue;
      }
      const { errors } = normalize(ev.source, ev.originalInput);
      ev.errorCode = null;
      ev.errorMessage = null;
      ev.nextRetryAt = null;
      processEvent(d, ev, errors, null);
      n++;
    }
  });
  return n;
}

/** Review-queue resolution: create with corrected fields, attach to a lead, or dismiss. */
export function resolveEvent(
  ctx: Ctx,
  eventId: string,
  input: { action: 'create' | 'attach' | 'dismiss'; fields?: Record<string, unknown>; leadId?: string; reason?: string },
) {
  return tx((d) => {
    const ev = d.ingestionEvents.find((e) => e.id === eventId);
    if (!ev) throw notFound('Event');
    if (ev.reviewState !== 'OPEN') throw conflict('This event has already been reviewed');
    if (input.action === 'dismiss') {
      ev.reviewState = 'DISMISSED';
      ev.reviewNote = input.reason || 'Dismissed';
    } else if (input.action === 'attach') {
      const lead = d.leads.find((l) => l.id === input.leadId);
      if (!lead) throw notFound('Lead');
      if (!ev.normalized) throw conflict('Event has no normalized payload');
      appendTouchpoint(d, lead, ev, ctx);
      ev.leadId = lead.id;
      ev.status = 'DUPLICATE';
      ev.reviewState = 'RESOLVED';
      ev.reviewNote = `Attached to ${lead.leadNo}`;
    } else {
      const merged = { ...ev.originalInput, ...(input.fields ?? {}), externalEventId: ev.externalEventId };
      const { event: norm, errors } = normalize(ev.source, merged);
      if (errors.length) throw conflict(errors.join('; '), 'STILL_INVALID');
      norm.externalEventId = ev.externalEventId;
      ev.normalized = norm;
      const lead = createLeadFromEvent(d, norm, ev.id, ctx);
      const owner = autoAssign(d, lead, ctx);
      ev.leadId = lead.id;
      ev.status = 'PROCESSED';
      ev.assignedEmployeeId = owner;
      ev.assignmentStatus = owner ? 'ASSIGNED' : 'UNASSIGNED';
      ev.reviewState = 'RESOLVED';
      ev.reviewNote = `Corrected and created ${lead.leadNo}`;
    }
    touch(ev);
    audit(d, ctx, `ingestion.review.${input.action}`, 'IngestionEvent', ev.id, null, { reviewState: ev.reviewState }, ev.reviewNote ?? '');
    return ev;
  });
}
