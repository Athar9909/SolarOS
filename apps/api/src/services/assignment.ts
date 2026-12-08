import { OPEN_STAGES } from '@solar/shared';
import type { DB, Lead, User } from '../db/types.js';
import { nowIso } from '../lib/time.js';
import { touch, uid } from '../lib/util.js';
import { addActivity, audit, escalationRecipients, notify, outbox, type Ctx } from './core.js';

export function openLeadCount(d: DB, userId: string): number {
  return d.leads.filter((l) => l.ownerId === userId && OPEN_STAGES.includes(l.stage)).length;
}

export function capacityOf(d: DB, u: User): number {
  return u.capacity ?? d.settings.assignment.defaultCapacity;
}

export function isSalesUser(d: DB, u: User): boolean {
  return !!d.roles.find((r) => r.id === u.roleId)?.receivesLeads;
}

/** Eligible pool in stable order (employee code). Explains why each user is (in)eligible. */
export function eligibility(d: DB, lead: Pick<Lead, 'branchId'>) {
  const s = d.settings.assignment;
  return d.users
    .filter((u) => isSalesUser(d, u))
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))
    .map((u) => {
      const open = openLeadCount(d, u.id);
      const cap = capacityOf(d, u);
      let reason: string | null = null;
      if (!u.active) reason = 'Inactive';
      else if (!u.acceptingLeads) reason = 'Not accepting leads';
      else if (open >= cap) reason = `At capacity (${open}/${cap})`;
      else if (s.territoryEnabled && lead.branchId && u.branchId !== lead.branchId) reason = 'Outside territory';
      return { user: u, open, capacity: cap, eligible: reason === null, reason };
    });
}

/**
 * Auto-assignment. Must run inside tx(). Steps mirror the spec:
 * lock cursor (implicit: tx is serialised) -> eligible pool in stable order -> next after cursor
 * (wrap) -> recheck capacity -> save owner + history -> advance cursor -> notification/outbox.
 * Returns the assigned user id or null (left in the unassigned queue + manager alert).
 */
export function autoAssign(d: DB, lead: Lead, ctx: Ctx | null, trigger = 'New lead'): string | null {
  if (lead.ownerId) return lead.ownerId; // only one active assignment per lead
  if (!d.settings.assignment.enabled) {
    alertUnassigned(d, lead, 'Auto-assignment is disabled');
    return null;
  }
  const pool = eligibility(d, lead).filter((e) => e.eligible);
  if (!pool.length) {
    alertUnassigned(d, lead, 'No eligible sales employee (unavailable, inactive or at capacity)');
    return null;
  }
  let chosen = pool[0];
  if (d.settings.assignment.strategy === 'LEAST_OPEN') {
    chosen = [...pool].sort((a, b) => a.open - b.open || a.user.employeeCode.localeCompare(b.user.employeeCode))[0];
  } else {
    const cursor = d.assignmentPolicy.cursorEmployeeCode;
    chosen = (cursor && pool.find((e) => e.user.employeeCode > cursor)) || pool[0];
  }
  // recheck capacity on the locked row
  if (openLeadCount(d, chosen.user.id) >= capacityOf(d, chosen.user)) {
    alertUnassigned(d, lead, 'Selected employee reached capacity');
    return null;
  }
  applyAssignment(d, lead, chosen.user.id, {
    mode: 'AUTO',
    reason: `${d.settings.assignment.strategy === 'LEAST_OPEN' ? 'Least open leads' : 'Round robin'} · ${trigger}`,
    ctx,
  });
  d.assignmentPolicy.cursorEmployeeCode = chosen.user.employeeCode;
  return chosen.user.id;
}

export function applyAssignment(
  d: DB,
  lead: Lead,
  toUserId: string | null,
  opts: { mode: 'AUTO' | 'MANUAL'; reason: string; ctx: Ctx | null },
) {
  const from = lead.ownerId;
  const at = nowIso();
  lead.ownerId = toUserId;
  lead.assignedAt = toUserId ? at : null;
  lead.needsRedistribution = false;
  lead.version++;
  touch(lead);
  d.assignmentHistory.push({ id: uid(), leadId: lead.id, fromUserId: from, toUserId, mode: opts.mode, reason: opts.reason, actorId: opts.ctx?.user.id ?? null, assignedAt: at });
  const toName = d.users.find((u) => u.id === toUserId)?.name ?? 'Unassigned';
  const fromName = d.users.find((u) => u.id === from)?.name;
  addActivity(d, {
    leadId: lead.id,
    actorId: opts.ctx?.user.id ?? null,
    type: 'ASSIGNMENT',
    title: from ? `Reassigned from ${fromName} to ${toName}` : `Assigned to ${toName}`,
    notes: opts.reason,
  });
  // Pending follow-ups move with the lead so the new owner sees them.
  for (const f of d.followUps) if (f.leadId === lead.id && f.status === 'PENDING') f.assigneeId = toUserId;
  if (toUserId) {
    notify(d, toUserId, {
      type: 'LEAD_ASSIGNED',
      title: `New lead assigned: ${lead.fullName}`,
      body: `${lead.leadNo} · ${lead.city || 'City not given'} · ${opts.mode === 'AUTO' ? 'auto-assigned' : 'assigned by manager'}`,
      link: `/leads/${lead.id}`,
    });
  }
  if (from && from !== toUserId) {
    notify(d, from, { type: 'LEAD_REASSIGNED', title: `Lead reassigned: ${lead.fullName}`, body: `Now owned by ${toName}. Reason: ${opts.reason}`, link: `/leads` });
  }
  outbox(d, 'lead.assigned', { leadId: lead.id, from, to: toUserId, mode: opts.mode });
  audit(d, opts.ctx, opts.mode === 'AUTO' ? 'lead.auto_assign' : 'lead.assign', 'Lead', lead.id, { ownerId: from }, { ownerId: toUserId }, opts.reason);
}

function alertUnassigned(d: DB, lead: Lead, why: string) {
  addActivity(d, { leadId: lead.id, type: 'SYSTEM', title: 'Placed in unassigned queue', notes: why });
  for (const r of escalationRecipients(d)) {
    notify(d, r, {
      type: 'LEAD_UNASSIGNED',
      title: `Unassigned lead: ${lead.fullName}`,
      body: `${lead.leadNo} needs manual assignment. ${why}.`,
      link: `/leads/${lead.id}`,
      dedupKey: `unassigned:${lead.id}`,
    });
  }
}

/** Retry the unassigned queue (called when availability/capacity changes or on demand). */
export function retryUnassigned(d: DB, ctx: Ctx | null): number {
  let n = 0;
  const queue = d.leads.filter((l) => !l.ownerId && l.stage === 'NEW').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const lead of queue) {
    if (!eligibility(d, lead).some((e) => e.eligible)) break;
    if (autoAssign(d, lead, ctx, 'Retry from unassigned queue')) n++;
  }
  return n;
}
