import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/store.js';
import { checkLoginRate, clearLoginRate, createSession, ctxOf, destroySession, requireAuth, SESSION_COOKIE } from '../lib/auth.js';
import { config } from '../lib/config.js';
import { unauthorized } from '../lib/errors.js';
import { durable } from '../db/store.js';
import { nowIso } from '../lib/time.js';
import { uid } from '../lib/util.js';
import { publicUser } from './helpers.js';

export const authRouter = Router();

const loginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(200) });

authRouter.post('/login', async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const key = `${req.ip}|${email}`;
  checkLoginRate(key);
  const user = db().users.find((u) => u.email === email);
  const ok = user && user.active && (await bcrypt.compare(password, user.passwordHash));
  if (!ok) {
    durable((d) =>
      d.auditLogs.push({ id: uid(), at: nowIso(), actorId: user?.id ?? null, action: 'auth.login_failed', entityType: 'User', entityId: user?.id ?? null, outcome: 'DENIED', before: null, after: null, requestId: req.requestId ?? null, note: 'Invalid credentials' }),
    );
    throw unauthorized('Invalid email or password');
  }
  clearLoginRate(key);
  const { token, expiresAt } = createSession(user.id);
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, expires: new Date(expiresAt), path: '/' });
  durable((d) =>
    d.auditLogs.push({ id: uid(), at: nowIso(), actorId: user.id, action: 'auth.login', entityType: 'User', entityId: user.id, outcome: 'SUCCESS', before: null, after: null, requestId: req.requestId ?? null, note: '' }),
  );
  res.json({ ok: true });
});

authRouter.post('/logout', (req, res) => {
  destroySession(req.cookies?.[SESSION_COOKIE]);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  const ctx = ctxOf(req);
  const d = db();
  res.json({
    user: publicUser(d, ctx.user),
    role: { id: ctx.role.id, key: ctx.role.key, name: ctx.role.name, permissions: ctx.role.permissions, documentCategories: ctx.role.documentCategories },
    company: { name: d.company.name },
    demoMode: config.demoMode,
    unreadNotifications: d.notifications.filter((n) => n.recipientId === ctx.user.id && !n.readAt).length,
  });
});

/** Demo helper: lists seeded accounts for the login screen. Disabled when DEMO_MODE=false. */
authRouter.get('/demo-accounts', (_req, res) => {
  if (!config.demoMode) return void res.json({ accounts: [] });
  const d = db();
  const accounts = d.users
    .filter((u) => u.active && u.email.endsWith('@solaros.example'))
    .map((u) => ({ name: u.name, email: u.email, role: d.roles.find((r) => r.id === u.roleId)?.name ?? '' }));
  res.json({ accounts, password: 'Demo@123' });
});
