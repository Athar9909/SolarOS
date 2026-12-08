import type { DocCategory, Scope } from '@solar/shared';
import { db, durable } from '../db/store.js';
import type { Activity, ActivityType, DB, Lead, Role, User } from '../db/types.js';
import { forbidden } from '../lib/errors.js';
import { nowIso } from '../lib/time.js';
import { sanitize, uid } from '../lib/util.js';

/** Request-scoped identity passed to every service call. */
export interface Ctx {
  user: User;
  role: Role;
  requestId: string | null;
}

// ---------------- RBAC ----------------

export function scopeOf(role: Role, resource: string, action: string): Scope {
  return role.permissions[`${resource}.${action}`] ?? 'none'; // deny by default
}

export function can(ctx: Ctx, resource: string, action: string): boolean {
  return scopeOf(ctx.role, resource, action) !== 'none';
}

/** Throws 403 (and audits the denial) when the role lacks the permission entirely. */
export function authorize(ctx: Ctx, resource: string, action: string): Scope {
  const s = scopeOf(ctx.role, resource, action);
  if (s === 'none') {
    auditDenied(ctx, `${resource}.${action}`, resource, null, 'Permission not granted to role');
    throw forbidden();
  }
  return s;
}

/** All users that report (directly or indirectly) to userId, plus the user. */
export function teamMemberIds(d: DB, userId: string): Set<string> {
  const ids = new Set<string>([userId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const u of d.users) {
      if (u.managerId && ids.has(u.managerId) && !ids.has(u.id)) {
        ids.add(u.id);
        grew = true;
      }
    }
  }
  return ids;
}

export function leadInScope(d: DB, ctx: Ctx, lead: Lead, scope: Scope): boolean {
  switch (scope) {
    case 'all':
      return true;
    case 'team':
      return lead.ownerId === null || teamMemberIds(d, ctx.user.id).has(lead.ownerId);
    case 'own':
      return lead.ownerId === ctx.user.id;
    case 'assigned':
      return (
        d.surveys.some((s) => s.leadId === lead.id && s.surveyorId === ctx.user.id) ||
        d.orders.some((o) => o.leadId === lead.id && o.installerId === ctx.user.id)
      );
    case 'linked':
      return d.orders.some((o) => o.leadId === lead.id);
    default:
      return false;
  }
}

/** Record-level check. 403 + audit when the record is outside the caller's scope. */
export function requireLeadAccess(ctx: Ctx, lead: Lead, resource: string, action: string): Scope {
  const scope = authorize(ctx, resource, action);
  if (!leadInScope(db(), ctx, lead, scope)) {
    auditDenied(ctx, `${resource}.${action}`, 'Lead', lead.id, `Record outside ${scope} scope`);
    throw forbidden('This record is not assigned to you or your team');
  }
  return scope;
}

export function leadFilter(ctx: Ctx, resource: string, action: string): (l: Lead) => boolean {
  const scope = scopeOf(ctx.role, resource, action);
  const d = db();
  if (scope === 'none') return () => false;
  if (scope === 'all') return () => true;
  if (scope === 'team') {
    const team = teamMemberIds(d, ctx.user.id);
    return (l) => l.ownerId === null || team.has(l.ownerId);
  }
  return (l) => leadInScope(d, ctx, l, scope);
}

export function canSeeDocCategory(role: Role, category: DocCategory): boolean {
  return role.documentCategories === 'ALL' || role.documentCategories.includes(category);
}

export function roleOf(d: DB, user: User): Role {
  return d.roles.find((r) => r.id === user.roleId)!;
}

export function isManagerLike(d: DB, user: User): boolean {
  const r = roleOf(d, user);
  return r.key === 'ADMIN' || r.key === 'MANAGER';
}

// ---------------- Audit ----------------

export function audit(
  d: DB,
  ctx: Ctx | null,
  action: string,
  entityType: string,
  entityId: string | null,
  before: unknown = null,
  after: unknown = null,
  note = '',
) {
  d.auditLogs.push({
    id: uid(),
    at: nowIso(),
    actorId: ctx?.user.id ?? null,
    action,
    entityType,
    entityId,
    outcome: 'SUCCESS',
    before: sanitize(before),
    after: sanitize(after),
    requestId: ctx?.requestId ?? null,
    note,
  });
}

export function auditDenied(ctx: Ctx, action: string, entityType: string, entityId: string | null, note: string) {
  durable((d) =>
    d.auditLogs.push({
      id: uid(),
      at: nowIso(),
      actorId: ctx.user.id,
      action,
      entityType,
      entityId,
      outcome: 'DENIED',
      before: null,
      after: null,
      requestId: ctx.requestId,
      note,
    }),
  );
}

// ---------------- Activities / notifications / outbox ----------------

export function addActivity(
  d: DB,
  a: { leadId?: string | null; orderId?: string | null; actorId?: string | null; type: ActivityType; title: string; notes?: string } & Partial<
    Pick<Activity, 'outcome' | 'durationSec' | 'at'>
  >,
): Activity {
  const t = nowIso();
  const act: Activity = {
    id: uid(),
    leadId: a.leadId ?? null,
    orderId: a.orderId ?? null,
    actorId: a.actorId ?? null,
    type: a.type,
    title: a.title,
    notes: a.notes ?? '',
    outcome: a.outcome ?? null,
    durationSec: a.durationSec ?? null,
    at: a.at ?? t,
    createdAt: t,
  };
  d.activities.push(act);
  return act;
}

export function notify(
  d: DB,
  recipientId: string | null | undefined,
  n: { type: string; title: string; body: string; link: string; dedupKey?: string },
) {
  if (!recipientId) return;
  if (n.dedupKey && d.notifications.some((x) => x.recipientId === recipientId && x.dedupKey === n.dedupKey)) return;
  d.notifications.push({
    id: uid(),
    recipientId,
    type: n.type,
    title: n.title,
    body: n.body,
    link: n.link,
    dedupKey: n.dedupKey ?? null,
    readAt: null,
    createdAt: nowIso(),
  });
}

/** Escalation recipients: configured users, falling back to active admins/managers. */
export function escalationRecipients(d: DB): string[] {
  const configured = d.settings.sla.escalationUserIds.filter((id) => d.users.find((u) => u.id === id && u.active));
  if (configured.length) return configured;
  return d.users.filter((u) => u.active && isManagerLike(d, u)).map((u) => u.id);
}

/** Manager of a user, else escalation recipients. */
export function managersOf(d: DB, userId: string | null): string[] {
  const u = userId ? d.users.find((x) => x.id === userId) : null;
  if (u?.managerId) return [u.managerId];
  return escalationRecipients(d);
}

export function usersWithRole(d: DB, key: string): User[] {
  const role = d.roles.find((r) => r.key === key);
  return role ? d.users.filter((u) => u.active && u.roleId === role.id) : [];
}

export function outbox(d: DB, type: string, payload: Record<string, unknown>) {
  d.outbox.push({ id: uid(), type, payload, status: 'PENDING', createdAt: nowIso(), deliveredAt: null });
}

export function userName(d: DB, id: string | null | undefined): string {
  if (!id) return '—';
  return d.users.find((u) => u.id === id)?.name ?? 'Unknown';
}
