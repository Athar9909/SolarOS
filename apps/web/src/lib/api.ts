import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fieldErrors: Record<string, string> | null = null,
    public requestId: string | null = null,
  ) {
    super(message);
  }
}

type Opts = { method?: string; body?: unknown; form?: FormData; headers?: Record<string, string> };
let sessionVersion = 0;
let readVersion = 0;
const pendingReads = new Map<string, Promise<unknown>>();
const readCache = new Map<string, { data: unknown; until: number }>();

export function resetApiSession() {
  sessionVersion++;
  readVersion++;
  pendingReads.clear();
  readCache.clear();
}

const cacheTtl = (path: string) => path === '/directory' ? 60_000 : path === '/auth/demo-accounts' ? 300_000 : 0;

export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const version = sessionVersion;
  const reads = readVersion;
  const method = opts.method ?? (opts.body !== undefined || opts.form ? 'POST' : 'GET');
  const shareRead = method === 'GET' && !opts.headers;
  const key = `${version}:${path}`;
  if (shareRead) {
    const cached = readCache.get(key);
    if (cached && cached.until > Date.now()) return cached.data as T;
    if (pendingReads.has(key)) return pendingReads.get(key) as Promise<T>;
  }
  const task = request<T>(path, { ...opts, method }, version).then((data) => {
    if (version === sessionVersion) {
      if (method !== 'GET') { readVersion++; readCache.clear(); pendingReads.clear(); }
      else if (reads === readVersion && shareRead && cacheTtl(path)) readCache.set(key, { data, until: Date.now() + cacheTtl(path) });
    }
    return data;
  });
  if (shareRead) pendingReads.set(key, task);
  try {
    return await task;
  } finally {
    if (pendingReads.get(key) === task) pendingReads.delete(key);
  }
}

async function request<T>(path: string, opts: Opts, version: number): Promise<T> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(`/api/v1${path}`, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, credentials: 'same-origin' });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    if (res.status === 401 && version === sessionVersion && !path.startsWith('/auth/')) window.dispatchEvent(new Event('auth:expired'));
    throw new ApiError(res.status, data?.code ?? 'ERROR', data?.message ?? `Request failed (${res.status})`, data?.fieldErrors ?? null, data?.requestId ?? null);
  }
  return data as T;
}

export const post = <T = any>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });
export const patch = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body });
export const del = <T = any>(path: string, body?: unknown) => api<T>(path, { method: 'DELETE', body });

/** Minimal data hook: fetch on mount / when path changes, with manual reload. */
export function useApi<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError(e as ApiError);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void reload();
    return () => { seq.current++; };
  }, [reload]);
  return { data, error, loading, reload, setData };
}

export function newIdempotencyKey() {
  return crypto.randomUUID();
}
