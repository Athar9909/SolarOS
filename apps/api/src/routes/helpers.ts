import type { Request } from 'express';
import type { ZodTypeAny, z } from 'zod';
import type { DB, User } from '../db/types.js';

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  return schema.parse(data);
}

export function qs(req: Request, key: string): string | undefined {
  const v = (req.query as Record<string, unknown>)[key];
  if (Array.isArray(v)) return String(v[0]);
  return v === undefined || v === '' ? undefined : String(v);
}

export function qnum(req: Request, key: string, def: number): number {
  const v = Number(qs(req, key));
  return Number.isFinite(v) && v > 0 ? v : def;
}

export function param(req: Request, key: string): string {
  return String((req.params as Record<string, string>)[key]);
}

export function publicUser(d: DB, u: User) {
  const { passwordHash: _ph, ...rest } = u;
  const role = d.roles.find((r) => r.id === u.roleId);
  return {
    ...rest,
    roleKey: role?.key ?? '',
    roleName: role?.name ?? '',
    managerName: d.users.find((x) => x.id === u.managerId)?.name ?? null,
    teamName: d.teams.find((t) => t.id === u.teamId)?.name ?? null,
    branchName: d.branches.find((b) => b.id === u.branchId)?.name ?? null,
  };
}
