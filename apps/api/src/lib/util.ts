import crypto from 'node:crypto';
import type { DB } from '../db/types.js';
import { nowIso } from './time.js';

export const uid = () => crypto.randomUUID();

/** Human-friendly sequential numbers (LD-0001, SQ-2026-0001 ...). Must be called inside tx(). */
export function nextNumber(d: DB, key: string, prefix: string, pad = 4, withYear = false): string {
  d.counters[key] = (d.counters[key] ?? 0) + 1;
  const year = new Date().getUTCFullYear();
  return `${prefix}${withYear ? `-${year}` : ''}-${String(d.counters[key]).padStart(pad, '0')}`;
}

export function stamp<T extends object>(obj: T): T & { id: string; createdAt: string; updatedAt: string } {
  const t = nowIso();
  return { id: uid(), createdAt: t, updatedAt: t, ...obj };
}

export function touch(obj: { updatedAt: string }) {
  obj.updatedAt = nowIso();
}

export function paginate<T>(rows: T[], page = 1, pageSize = 25) {
  const size = Math.min(Math.max(pageSize, 1), 200);
  const p = Math.max(page, 1);
  return { items: rows.slice((p - 1) * size, p * size), page: p, pageSize: size, total: rows.length, pages: Math.max(1, Math.ceil(rows.length / size)) };
}

/** Indian mobile normalisation to E.164. Returns null when not a valid Indian mobile. */
export function normalizeIndianPhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let digits = String(input).replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  return `+91${digits}`;
}

export function normalizeEmail(input: string | null | undefined): string | null {
  if (!input) return null;
  const e = String(input).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

export function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\r\n');
}

/** Strips secrets before writing to audit logs. */
export function sanitize<T>(obj: T): T {
  if (!obj || typeof obj !== 'object') return obj;
  const clone = JSON.parse(JSON.stringify(obj));
  const walk = (o: Record<string, unknown>) => {
    for (const k of Object.keys(o)) {
      if (/password|token|secret/i.test(k)) o[k] = '[redacted]';
      else if (o[k] && typeof o[k] === 'object') walk(o[k] as Record<string, unknown>);
    }
  };
  walk(clone);
  return clone;
}
