import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Scope } from '@solar/shared';
import { api, ApiError, post, resetApiSession } from './api';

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
  error: Error | null;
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
  const [error, setError] = useState<Error | null>(null);
  const authVersion = useRef(0);
  const refresh = useCallback(async () => {
    const version = authVersion.current;
    try {
      const user = await api<Me>('/auth/me');
      if (version === authVersion.current) { setMe(user); setError(null); }
    } catch (e) {
      if (version === authVersion.current) {
        if (e instanceof ApiError && e.status === 401) { setMe(null); setError(null); }
        else setError(e instanceof Error ? e : new Error('Could not reach SolarOS. Please retry.'));
      }
    } finally {
      if (version === authVersion.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const onExpired = () => { authVersion.current++; resetApiSession(); setMe(null); setError(null); };
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, [refresh]);
  const login = useCallback(
    async (email: string, password: string) => {
      authVersion.current++;
      resetApiSession();
      await post('/auth/login', { email, password });
      const user = await api<Me>('/auth/me');
      setMe(user);
      setError(null);
    },
    [],
  );
  const logout = useCallback(async () => {
    authVersion.current++;
    resetApiSession();
    await post('/auth/logout').catch(() => undefined);
    setMe(null);
    setError(null);
  }, []);
  const value = useMemo<AuthState>(
    () => ({
      me,
      loading,
      error,
      refresh,
      login,
      logout,
      scope: (r, a) => me?.role.permissions[`${r}.${a}`] ?? 'none',
      can: (r, a) => (me?.role.permissions[`${r}.${a}`] ?? 'none') !== 'none',
    }),
    [me, loading, error, refresh, login, logout],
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
