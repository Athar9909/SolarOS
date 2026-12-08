import { useState } from 'react';
import { Sun } from 'lucide-react';
import { useApi } from '../lib/api';
import { useAuth } from '../lib/app';
import { Button, Field } from '../components/ui';

export function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState('admin@solaros.example');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data } = useApi<{ accounts: { name: string; email: string; role: string }[]; password: string }>('/auth/demo-accounts');

  const submit = async (e?: React.FormEvent, creds?: { email: string; password: string }) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(creds?.email ?? email, creds?.password ?? password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center p-4 md:p-8">
      <div className="grid w-full max-w-4xl gap-4 lg:grid-cols-2">
        <section className="glass-strong flex flex-col rounded-[var(--radius-card)] p-7 shadow-md md:p-9">
          <div className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-full bg-ink text-white">
              <Sun className="size-[18px]" strokeWidth={1.75} />
            </span>
            <span className="headline text-[15px] font-semibold text-ink">SolarOS CRM</span>
          </div>
          <h1 className="headline mt-10 text-[26px] leading-8 font-bold text-ink">Sign in</h1>
          <p className="mt-1 text-sm text-ink-muted">Leads, quotations, orders and payments for rooftop solar installs.</p>
          <form onSubmit={submit} className="mt-7 space-y-4">
            <Field label="Work email">
              <input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <Field label="Password">
              <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            {error && (
              <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-red-900" role="alert">
                {error}
              </p>
            )}
            <Button variant="primary" type="submit" loading={busy} className="w-full">
              Sign in
            </Button>
          </form>
          <p className="mt-auto pt-10 text-xs text-ink-muted">Proof of concept. All people, numbers and documents are fictional; ad platforms and messages are simulated.</p>
        </section>

        {!!data?.accounts.length && (
          <section className="glass rounded-[var(--radius-card)] p-7 md:p-9">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="headline text-base font-semibold text-ink">Demo accounts</h2>
              <span className="text-xs text-ink-muted">
                Password <code className="rounded-md bg-white px-1.5 py-0.5 font-mono text-ink">{data.password}</code>
              </span>
            </div>
            <p className="mt-1 text-xs text-ink-muted">Each role sees a different, permission-checked view.</p>
            <ul className="mt-5 space-y-1.5">
              {data.accounts.map((a) => (
                <li key={a.email}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 rounded-full bg-white/70 px-4 py-2.5 text-left hover:shadow-[0_0_0_2px_var(--color-ink)]"
                    onClick={() => {
                      setEmail(a.email);
                      setPassword(data.password);
                      void submit(undefined, { email: a.email, password: data.password });
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-ink">{a.name}</span>
                      <span className="block truncate text-xs text-ink-muted">{a.email}</span>
                    </span>
                    <span className="shrink-0 text-xs text-ink-muted">{a.role}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
