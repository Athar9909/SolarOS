import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Scope } from '@solar/shared';
import { api, ApiError, post } from './api';

export interface Me {
  user: { id: string; name: string; email: string; roleKey: string; roleName: string; employeeCode: string; teamName: string | null };
  role: { id: string; key: string; name: string; permissions: Record<string, Scope>; documentCategories: string[] | 'ALL' };
  company: { name: string };
  demoMode: boolean;
  unreadNotifications: number;
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (resource: string, action: string) => boolean;
  scope: (resource: string, action: string) => Scope;
}

const AuthCtx = createContext<AuthState>(null as never);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      setMe(await api<Me>('/auth/me'));
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const onExpired = () => setMe(null);
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, [refresh]);
  const login = useCallback(
    async (email: string, password: string) => {
      await post('/auth/login', { email, password });
      await refresh();
    },
    [refresh],
  );
  const logout = useCallback(async () => {
    await post('/auth/logout').catch(() => undefined);
    setMe(null);
  }, []);
  const value = useMemo<AuthState>(
    () => ({
      me,
      loading,
      refresh,
      login,
      logout,
      scope: (r, a) => me?.role.permissions[`${r}.${a}`] ?? 'none',
      can: (r, a) => (me?.role.permissions[`${r}.${a}`] ?? 'none') !== 'none',
    }),
    [me, loading, refresh, login, logout],
  );
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
export const useAuth = () => useContext(AuthCtx);

// ---------------- Toasts ----------------
type Toast = { id: number; kind: 'success' | 'error' | 'info'; text: string };
const ToastCtx = createContext<{ success: (t: string) => void; error: (e: unknown) => void; info: (t: string) => void }>(null as never);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 4000);
  }, []);
  const value = useMemo(
    () => ({
      success: (t: string) => push('success', t),
      info: (t: string) => push('info', t),
      error: (e: unknown) => push('error', e instanceof ApiError || e instanceof Error ? e.message : String(e)),
    }),
    [push],
  );
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-24 z-[100] lg:bottom-4 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm shadow-lg ${t.kind === 'error' ? 'bg-danger text-white' : 'bg-ink text-white'}`}
          >
            {t.kind === 'success' && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-volt" aria-hidden />}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
