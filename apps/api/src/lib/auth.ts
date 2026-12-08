import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, tx } from '../db/store.js';
import type { Ctx } from '../services/core.js';
import { config } from './config.js';
import { tooMany, unauthorizedErr } from './authErrors.js';
import { nowIso } from './time.js';
import { uid } from './util.js';

export const SESSION_COOKIE = 'solar_sid';
const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

export function createSession(userId: string): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + config.sessionHours * 3600 * 1000).toISOString();
  tx((d) => {
    // prune expired sessions
    const now = nowIso();
    d.sessions = d.sessions.filter((s) => s.expiresAt > now);
    d.sessions.push({ id: uid(), tokenHash: hashToken(token), userId, createdAt: now, expiresAt });
  });
  return { token, expiresAt };
}

export function destroySession(token: string | undefined) {
  if (!token) return;
  const h = hashToken(token);
  tx((d) => {
    d.sessions = d.sessions.filter((s) => s.tokenHash !== h);
  });
}

export function sessionMiddleware(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
  if (token) {
    const d = db();
    const h = hashToken(token);
    const s = d.sessions.find((x) => x.tokenHash === h && x.expiresAt > nowIso());
    const user = s ? d.users.find((u) => u.id === s.userId && u.active) : undefined;
    const role = user ? d.roles.find((r) => r.id === user.roleId) : undefined;
    if (user && role) req.ctx = { user, role, requestId: req.requestId ?? null };
  }
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.ctx) return next(unauthorizedErr());
  next();
}

export function ctxOf(req: Request): Ctx {
  if (!req.ctx) throw unauthorizedErr();
  return req.ctx;
}

// ---- simple in-memory login rate limiter: 10 attempts / 15 min per IP+email ----
const attempts = new Map<string, number[]>();
export function checkLoginRate(key: string) {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const list = (attempts.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= 10) throw tooMany();
  list.push(now);
  attempts.set(key, list);
}
export function clearLoginRate(key: string) {
  attempts.delete(key);
}
