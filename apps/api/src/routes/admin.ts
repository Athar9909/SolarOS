import fs from 'node:fs';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { DOC_CATEGORIES, OPEN_STAGES, RESOURCES, SCOPES } from '@solar/shared';
import { db, replaceDb, tx } from '../db/store.js';
import type { Role, User } from '../db/types.js';
import { ctxOf } from '../lib/auth.js';
import { config } from '../lib/config.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { inIstRange, istMonthRange } from '../lib/time.js';
import { paginate, stamp, touch } from '../lib/util.js';
import { capacityOf, openLeadCount, retryUnassigned } from '../services/assignment.js';
import { audit, authorize, escalationRecipients, notify, teamMemberIds, type Ctx } from '../services/core.js';
import { runJobs } from '../services/jobs.js';
import { buildSeedDb } from '../seed/seed.js';
import { param, parse, publicUser, qnum, qs } from './helpers.js';

export const adminRouter = Router();

// ---------------- Employees ----------------

function visibleUsers(ctx: Ctx): User[] {
  const d = db();
  const scope = authorize(ctx, 'users', 'read');
  if (scope === 'all') return d.users;
  if (scope === 'team') {
    const team = teamMemberIds(d, ctx.user.id);
    return d.users.filter((u) => team.has(u.id));
  }
  return d.users.filter((u) => u.id === ctx.user.id);
}

function employeeRow(u: User) {
  const d = db();
  const month = istMonthRange();
  const won = d.orders.filter((o) => o.salesOwnerId === u.id && o.status !== 'CANCELLED' && inIstRange(o.convertedAt, month.from, month.to));
  return {
    ...publicUser(d, u),
    openLeads: openLeadCount(d, u.id),
    effectiveCapacity: capacityOf(d, u),
    monthWon: won.length,
    monthBookedPaise: won.reduce((a, o) => a + o.totalPaise, 0),
    overdueFollowUps: d.followUps.filter((f) => f.assigneeId === u.id && f.status === 'PENDING' && new Date(f.dueAt) < new Date()).length,
  };
}

adminRouter.get('/employees', (req, res) => {
  const ctx = ctxOf(req);
  const q = qs(req, 'q')?.toLowerCase();
  const role = qs(req, 'roleKey');
  let rows = visibleUsers(ctx);
  if (q) rows = rows.filter((u) => `${u.name} ${u.email} ${u.employeeCode} ${u.phone}`.toLowerCase().includes(q));
  if (role) rows = rows.filter((u) => db().roles.find((r) => r.id === u.roleId)?.key === role);
  if (qs(req, 'active') === 'true') rows = rows.filter((u) => u.active);
  res.json({ items: rows.sort((a, b) => a.employeeCode.localeCompare(b.employeeCode)).map(employeeRow) });
});

/** Lightweight directory for pickers (any signed-in user). */
adminRouter.get('/directory', (req, res) => {
  ctxOf(req);
  const d = db();
  res.json({
    users: d.users.filter((u) => u.active).map((u) => {
      const r = d.roles.find((x) => x.id === u.roleId)!;
      return { id: u.id, name: u.name, employeeCode: u.employeeCode, roleKey: r.key, roleName: r.name, receivesLeads: r.receivesLeads, fieldRole: r.permissions['surveys.update'] === 'assigned' };
    }),
    branches: d.branches.map((b) => ({ id: b.id, name: b.name })),
    teams: d.teams.map((t) => ({ id: t.id, name: t.name })),
    roles: d.roles.map((r) => ({ id: r.id, name: r.name, key: r.key })),
  });
});

adminRouter.get('/employees/:id', (req, res) => {
  const ctx = ctxOf(req);
  const u = visibleUsers(ctx).find((x) => x.id === param(req, 'id'));
  if (!u) throw notFound('Employee');
  res.json(employeeRow(u));
});

const employeeSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  phone: z.string().trim().max(20).default(''),
  employeeCode: z.string().trim().min(2).max(20),
  department: z.string().trim().max(40).default('Sales'),
  roleId: z.string(),
  managerId: z.string().nullable().default(null),
  teamId: z.string().nullable().default(null),
  branchId: z.string().nullable().default(null),
  territory: z.string().trim().max(60).default(''),
  capacity: z.number().int().min(1).max(500).nullable().default(null),
  monthlyTargetPaise: z.number().int().min(0).default(0),
  joiningDate: z.string().default(''),
  acceptingLeads: z.boolean().default(true),
  password: z.string().min(8).max(100),
});

function activeAdmins(excludeId?: string) {
  const d = db();
  const admin = d.roles.find((r) => r.key === 'ADMIN')!;
  return d.users.filter((u) => u.active && u.roleId === admin.id && u.id !== excludeId).length;
}

adminRouter.post('/employees', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'users', 'create');
  const body = parse(employeeSchema, req.body);
  const user = tx((d) => {
    if (d.users.some((u) => u.email === body.email)) throw conflict('Email already in use');
    if (d.users.some((u) => u.employeeCode === body.employeeCode)) throw conflict('Employee code already in use');
    if (!d.roles.some((r) => r.id === body.roleId)) throw badRequest('Invalid role', { roleId: 'Invalid' });
    const { password, ...rest } = body;
    const u: User = stamp({ ...rest, passwordHash: bcrypt.hashSync(password, 10), active: true });
    d.users.push(u);
    audit(d, ctx, 'user.create', 'User', u.id, null, { email: u.email, roleId: u.roleId });
    return u;
  });
  res.status(201).json(employeeRow(user));
});

const employeePatch = employeeSchema.partial().extend({ active: z.boolean().optional(), password: z.string().min(8).max(100).optional() });

adminRouter.patch('/employees/:id', (req, res) => {
  const ctx = ctxOf(req);
  const scope = authorize(ctx, 'users', 'update');
  const body = parse(employeePatch, req.body);
  const updated = tx((d) => {
    const u = d.users.find((x) => x.id === param(req, 'id'));
    if (!u) throw notFound('Employee');
    if (scope === 'team' && !teamMemberIds(d, ctx.user.id).has(u.id)) throw forbidden('Not in your team');
    if (scope === 'own' && u.id !== ctx.user.id) throw forbidden();
    const isAdmin = d.roles.find((r) => r.id === u.roleId)?.key === 'ADMIN';
    if (body.roleId && body.roleId !== u.roleId) {
      authorize(ctx, 'roles', 'manage');
      if (isAdmin && activeAdmins(u.id) === 0) throw conflict('Cannot remove the last active administrator', 'LAST_ADMIN');
    }
    if (body.active === false && isAdmin && activeAdmins(u.id) === 0) throw conflict('Cannot deactivate the last active administrator', 'LAST_ADMIN');
    if (scope === 'team' && (body.roleId || body.email || body.password)) throw forbidden('Managers can change availability, capacity and targets only');
    if (body.email && d.users.some((x) => x.email === body.email && x.id !== u.id)) throw conflict('Email already in use');
    const before = { roleId: u.roleId, active: u.active, acceptingLeads: u.acceptingLeads, capacity: u.capacity };
    const { password, ...fields } = body;
    Object.assign(u, fields);
    if (password) u.passwordHash = bcrypt.hashSync(password, 10);
    if (body.active === false) {
      u.acceptingLeads = false;
      d.sessions = d.sessions.filter((s) => s.userId !== u.id);
      const open = d.leads.filter((l) => l.ownerId === u.id && OPEN_STAGES.includes(l.stage));
      for (const l of open) l.needsRedistribution = true;
      if (open.length)
        for (const m of escalationRecipients(d))
          notify(d, m, { type: 'REDISTRIBUTE', title: `${u.name} deactivated`, body: `${open.length} open lead(s) flagged for redistribution`, link: '/leads?redistribute=1' });
    }
    touch(u);
    const after = { roleId: u.roleId, active: u.active, acceptingLeads: u.acceptingLeads, capacity: u.capacity };
    audit(d, ctx, before.roleId !== after.roleId ? 'user.role_change' : 'user.update', 'User', u.id, before, after);
    const availabilityChanged = body.active !== undefined || body.acceptingLeads !== undefined || body.capacity !== undefined || body.roleId !== undefined;
    if (availabilityChanged && u.active && u.acceptingLeads) retryUnassigned(d, ctx);
    return u;
  });
  res.json(employeeRow(updated));
});

// ---------------- Teams ----------------

adminRouter.get('/teams', (req, res) => {
  ctxOf(req);
  const d = db();
  res.json({
    items: d.teams.map((t) => ({
      ...t,
      managerName: d.users.find((u) => u.id === t.managerId)?.name ?? null,
      branchName: d.branches.find((b) => b.id === t.branchId)?.name ?? null,
      members: d.users.filter((u) => u.teamId === t.id).map((u) => employeeRow(u)),
    })),
  });
});

const teamSchema = z.object({ name: z.string().trim().min(2).max(60), managerId: z.string().nullable().default(null), branchId: z.string().nullable().default(null), description: z.string().max(200).default('') });
adminRouter.post('/teams', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'users', 'create');
  const body = parse(teamSchema, req.body);
  const team = tx((d) => {
    const t = stamp(body);
    d.teams.push(t);
    audit(d, ctx, 'team.create', 'Team', t.id, null, body);
    return t;
  });
  res.status(201).json(team);
});
adminRouter.patch('/teams/:id', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'users', 'create');
  const body = parse(teamSchema.partial(), req.body);
  const team = tx((d) => {
    const t = d.teams.find((x) => x.id === param(req, 'id'));
    if (!t) throw notFound('Team');
    Object.assign(t, body);
    touch(t);
    audit(d, ctx, 'team.update', 'Team', t.id, null, body);
    return t;
  });
  res.json(team);
});

// ---------------- Roles & permissions ----------------

adminRouter.get('/roles', (req, res) => {
  authorize(ctxOf(req), 'roles', 'read');
  const d = db();
  res.json({ items: d.roles.map((r) => ({ ...r, userCount: d.users.filter((u) => u.roleId === r.id && u.active).length })), resources: RESOURCES, scopes: SCOPES });
});

const permSchema = z.record(z.string().regex(/^[a-z]+\.[a-z_]+$/), z.enum(SCOPES));
const roleSchema = z.object({
  name: z.string().trim().min(2).max(40),
  description: z.string().max(200).default(''),
  receivesLeads: z.boolean().default(false),
  permissions: permSchema,
  documentCategories: z.union([z.literal('ALL'), z.array(z.enum(DOC_CATEGORIES))]).default('ALL'),
});

function cleanPerms(p: Record<string, string>): Role['permissions'] {
  const valid = new Set(RESOURCES.flatMap((r) => r.actions.map((a) => `${r.key}.${a}`)));
  const out: Role['permissions'] = {};
  for (const [k, v] of Object.entries(p)) if (valid.has(k) && v !== 'none') out[k] = v as Role['permissions'][string];
  return out;
}

adminRouter.post('/roles', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'roles', 'manage');
  const body = parse(roleSchema, req.body);
  const role = tx((d) => {
    const key = body.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    if (d.roles.some((r) => r.key === key)) throw conflict('A role with this name already exists');
    const r: Role = stamp({ ...body, key, system: false, permissions: cleanPerms(body.permissions) });
    d.roles.push(r);
    audit(d, ctx, 'role.create', 'Role', r.id, null, { name: r.name, permissions: r.permissions });
    return r;
  });
  res.status(201).json(role);
});

adminRouter.patch('/roles/:id', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'roles', 'manage');
  const body = parse(roleSchema.partial(), req.body);
  const role = tx((d) => {
    const r = d.roles.find((x) => x.id === param(req, 'id'));
    if (!r) throw notFound('Role');
    if (r.key === 'ADMIN') throw forbidden('The Administrator role is locked to full access');
    const before = { permissions: r.permissions, documentCategories: r.documentCategories, receivesLeads: r.receivesLeads };
    if (body.permissions) r.permissions = cleanPerms(body.permissions);
    if (body.name) r.name = body.name;
    if (body.description !== undefined) r.description = body.description;
    if (body.receivesLeads !== undefined) r.receivesLeads = body.receivesLeads;
    if (body.documentCategories !== undefined) r.documentCategories = body.documentCategories;
    touch(r);
    audit(d, ctx, 'role.permissions_change', 'Role', r.id, before, { permissions: r.permissions, documentCategories: r.documentCategories, receivesLeads: r.receivesLeads });
    return r;
  });
  res.json(role);
});

// ---------------- Settings ----------------

adminRouter.get('/settings', (req, res) => {
  authorize(ctxOf(req), 'settings', 'read');
  const d = db();
  res.json({ company: d.company, settings: d.settings, branches: d.branches, integrations: d.integrations });
});

adminRouter.patch('/settings', (req, res) => {
  const ctx = ctxOf(req);
  authorize(ctx, 'settings', 'update');
  const body = z
    .object({
      company: z.record(z.string()).optional(),
      settings: z.record(z.unknown()).optional(),
    })
    .parse(req.body);
  const out = tx((d) => {
    const before = { company: { ...d.company }, settings: JSON.parse(JSON.stringify(d.settings)) };
    if (body.company) for (const k of ['name', 'legalName', 'address', 'phone', 'email', 'gstin'] as const) if (body.company[k] !== undefined) d.company[k] = body.company[k];
    if (body.settings) {
      const s = body.settings as Record<string, Record<string, unknown> | unknown[]>;
      for (const section of Object.keys(s)) {
        if (!(section in d.settings)) continue;
        const cur = (d.settings as unknown as Record<string, unknown>)[section];
        if (Array.isArray(s[section]) || typeof s[section] !== 'object') (d.settings as unknown as Record<string, unknown>)[section] = s[section];
        else Object.assign(cur as object, s[section]);
      }
      const a = d.settings.assignment;
      if (a.defaultCapacity < 1 || !['ROUND_ROBIN', 'LEAST_OPEN'].includes(a.strategy)) throw badRequest('Invalid assignment settings');
      if (d.settings.quotation.discountApprovalThresholdBps < 0 || d.settings.quotation.discountApprovalThresholdBps > 10000) throw badRequest('Invalid discount threshold');
      if (d.settings.documents.maxSizeMb < 1 || d.settings.documents.maxSizeMb > 25) throw badRequest('File limit must be 1–25 MB');
    }
    audit(d, ctx, 'settings.update', 'Settings', null, before, { company: d.company, settings: d.settings });
    if (body.settings?.assignment && d.settings.assignment.enabled) retryUnassigned(d, ctx);
    return { company: d.company, settings: d.settings };
  });
  res.json(out);
});

// ---------------- Audit ----------------

adminRouter.get('/audit-logs', (req, res) => {
  const ctx = ctxOf(req);
  const scope = authorize(ctx, 'audit', 'read');
  const d = db();
  let rows = [...d.auditLogs];
  if (scope !== 'all') {
    const team = teamMemberIds(d, ctx.user.id);
    rows = rows.filter((r) => r.actorId && team.has(r.actorId));
  }
  const entity = qs(req, 'entityType');
  const action = qs(req, 'action')?.toLowerCase();
  const outcome = qs(req, 'outcome');
  const actor = qs(req, 'actorId');
  const entityId = qs(req, 'entityId');
  if (entity) rows = rows.filter((r) => r.entityType === entity);
  if (action) rows = rows.filter((r) => r.action.toLowerCase().includes(action));
  if (outcome) rows = rows.filter((r) => r.outcome === outcome);
  if (actor) rows = rows.filter((r) => r.actorId === actor);
  if (entityId) rows = rows.filter((r) => r.entityId === entityId);
  rows.sort((a, b) => b.at.localeCompare(a.at));
  const page = paginate(rows, qnum(req, 'page', 1), qnum(req, 'pageSize', 30));
  res.json({ ...page, items: page.items.map((r) => ({ ...r, actorName: d.users.find((u) => u.id === r.actorId)?.name ?? 'System' })) });
});

// ---------------- Notifications ----------------

adminRouter.get('/notifications', (req, res) => {
  const ctx = ctxOf(req);
  const mine = db().notifications.filter((n) => n.recipientId === ctx.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ items: mine.slice(0, 60), unread: mine.filter((n) => !n.readAt).length });
});
adminRouter.patch('/notifications/:id', (req, res) => {
  const ctx = ctxOf(req);
  const n = tx((d) => {
    const n = d.notifications.find((x) => x.id === param(req, 'id') && x.recipientId === ctx.user.id);
    if (!n) throw notFound('Notification');
    n.readAt = req.body?.read === false ? null : new Date().toISOString();
    return n;
  });
  res.json(n);
});
adminRouter.post('/notifications/read-all', (req, res) => {
  const ctx = ctxOf(req);
  tx((d) => d.notifications.forEach((n) => n.recipientId === ctx.user.id && !n.readAt && (n.readAt = new Date().toISOString())));
  res.json({ ok: true });
});

// ---------------- System (demo helpers) ----------------

adminRouter.post('/system/run-jobs', (req, res) => {
  authorize(ctxOf(req), 'leads', 'assign');
  res.json(runJobs());
});

adminRouter.post('/system/reset-demo', (req, res) => {
  const ctx = ctxOf(req);
  if (!config.demoMode) throw forbidden('Demo reset is disabled');
  if (ctx.role.key !== 'ADMIN') throw forbidden('Only administrators can reset the demo');
  const sessions = db().sessions;
  fs.rmSync(config.uploadDir, { recursive: true, force: true });
  fs.rmSync(config.pdfDir, { recursive: true, force: true });
  const fresh = buildSeedDb(); // also writes the fictional sample files
  fresh.sessions = sessions.filter((s) => fresh.users.some((u) => u.id === s.userId));
  replaceDb(fresh);
  res.json({ ok: true });
});
