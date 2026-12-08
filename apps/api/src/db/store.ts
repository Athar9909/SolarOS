import fs from 'node:fs';
import path from 'node:path';
import { config } from '../lib/config.js';
import type { DB } from './types.js';

/**
 * POC persistence layer.
 *
 * The whole dataset lives in memory and is written atomically (tmp file + rename) to
 * data/db.json after every successful transaction. `tx()` gives all-or-nothing semantics:
 * the callback runs synchronously (no awaits), so the single Node process serialises all
 * writes — equivalent to a table lock in the PostgreSQL design. If the callback throws, the
 * in-memory state is restored from a snapshot, so partial writes never persist.
 *
 * Swapping to PostgreSQL + Prisma means re-implementing this module and the repositories that
 * use `tx()`; services already treat it as a transaction boundary.
 */

let state: DB | null = null;
let depth = 0;
let deferred: ((d: DB) => void)[] = [];

/**
 * Writes that must survive even if the surrounding transaction rolls back
 * (e.g. auditing a denied operation that then throws 403).
 */
export function durable(fn: (d: DB) => void): void {
  if (depth === 0) tx(fn);
  else deferred.push(fn);
}

function flushDeferred() {
  if (!deferred.length) return;
  const fns = deferred;
  deferred = [];
  tx((d) => fns.forEach((f) => f(d)));
}

export function dbExists(): boolean {
  return fs.existsSync(config.dbFile);
}

export function loadDb(): DB {
  if (!dbExists()) {
    throw new Error(`No database found at ${config.dbFile}. Run "npm run seed" first.`);
  }
  state = JSON.parse(fs.readFileSync(config.dbFile, 'utf8')) as DB;
  return state;
}

export function replaceDb(next: DB): void {
  state = next;
  persist();
}

export function db(): DB {
  if (!state) loadDb();
  return state!;
}

function persist(): void {
  fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
  const tmp = `${config.dbFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, config.dbFile);
}

export function tx<T>(fn: (d: DB) => T): T {
  const d = db();
  if (depth > 0) return fn(d); // nested: part of the outer transaction
  const snapshot = JSON.stringify(d);
  depth++;
  try {
    const result = fn(d);
    if (result instanceof Promise) throw new Error('tx() callbacks must be synchronous');
    persist();
    return result;
  } catch (err) {
    state = JSON.parse(snapshot) as DB;
    throw err;
  } finally {
    depth--;
    if (depth === 0) flushDeferred();
  }
}
