import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell, BarChart3, LayoutGrid, ClipboardList, Cog, FileText, Gauge, Hammer, History, IndianRupee, LogOut, Plug, Receipt, ShieldCheck, Sun, UserRound, Users, UsersRound, X, CalendarCheck2, Contact, MapPinned,
} from 'lucide-react';
import { api, patch, post, useApi } from '../lib/api';
import { useAuth, useToast } from '../lib/app';
import { timeAgo } from '../lib/format';
import { Avatar, Button, cx, Empty, Loading } from './ui';

type Item = { to: string; label: string; icon: ReactNode; show: boolean; end?: boolean; count?: number };

// Bottom dock (phones and tablets): the first four destinations the role can open, in this order.
const DOCK_ORDER = ['/', '/leads', '/my-leads', '/orders', '/reports', '/follow-ups', '/invoices', '/payments', '/surveys', '/quotations'];
const DOCK_LABEL: Record<string, string> = { '/my-leads': 'My leads', '/orders': 'Orders' };

export function Layout() {
  const { me, can, scope, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [unread, setUnread] = useState(me?.unreadNotifications ?? 0);
  const [overdue, setOverdue] = useState(0);
  const loc = useLocation();
  const canFollowUps = can('activities', 'read');
  useEffect(() => setMobileOpen(false), [loc.pathname]);
  useEffect(() => {
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (busy || document.visibilityState === 'hidden') return;
      busy = true;
      try {
        await Promise.all([
          api<{ unread: number }>('/notifications').then((r) => { if (!stopped) setUnread(r.unread); }),
          canFollowUps ? api<{ counts: { overdue: number } }>('/follow-ups?tab=overdue&pageSize=1').then((r) => { if (!stopped) setOverdue(r.counts.overdue); }) : Promise.resolve(),
        ]);
      } catch { /* The page reports request errors; badges keep their last count. */ }
      finally { busy = false; }
    };
    void tick();
    const t = setInterval(tick, 60000);
    document.addEventListener('visibilitychange', tick);
    return () => { stopped = true; clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [canFollowUps]);
  if (!me) return null;
  const broad = (r: string, a: string) => ['all', 'team'].includes(scope(r, a));
  const groups: { title: string; items: Item[] }[] = [
    {
      title: 'Sales',
      items: [
        { to: '/', label: 'Overview', icon: <Gauge />, show: can('reports', 'read'), end: true },
        { to: '/leads', label: 'Leads', icon: <ClipboardList />, show: broad('leads', 'read'), end: true },
        { to: '/my-leads', label: 'My Leads', icon: <UserRound />, show: scope('leads', 'read') === 'own' },
        { to: '/follow-ups', label: 'Follow-ups', icon: <CalendarCheck2 />, show: canFollowUps, count: overdue },
        { to: '/customers', label: 'Customers', icon: <Contact />, show: can('leads', 'read') },
        { to: '/surveys', label: 'Surveys', icon: <MapPinned />, show: can('surveys', 'read') },
        { to: '/quotations', label: 'Quotations', icon: <FileText />, show: ['all', 'team', 'own'].includes(scope('quotations', 'read')) },
      ],
    },
    {
      title: 'Operations & Finance',
      items: [
        { to: '/orders', label: 'Orders / Installations', icon: <Hammer />, show: can('orders', 'read') },
        { to: '/invoices', label: 'Invoices', icon: <Receipt />, show: can('invoices', 'read') },
        { to: '/payments', label: 'Payments', icon: <IndianRupee />, show: can('payments', 'read') },
      ],
    },
    {
      title: 'Team & Insights',
      items: [
        { to: '/employees', label: 'Employees', icon: <Users />, show: broad('users', 'read') },
        { to: '/teams', label: 'Teams', icon: <UsersRound />, show: broad('users', 'read') },
        { to: '/reports', label: 'Reports', icon: <BarChart3 />, show: can('reports', 'read') },
      ],
    },
    {
      title: 'Administration',
      items: [
        { to: '/integrations', label: 'Integrations', icon: <Plug />, show: can('integrations', 'read') },
        { to: '/roles', label: 'Roles & Permissions', icon: <ShieldCheck />, show: can('roles', 'read') },
        { to: '/audit', label: 'Audit Logs', icon: <History />, show: can('audit', 'read') },
        { to: '/settings', label: 'Settings', icon: <Cog />, show: can('settings', 'read') },
      ],
    },
  ];

  const shown = groups.flatMap((g) => g.items).filter((i) => i.show);
  const dock = DOCK_ORDER.map((to) => shown.find((i) => i.to === to)).filter((i): i is Item => !!i).slice(0, 4);
  const inDock = dock.some((i) => (i.to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(i.to)));

  const sidebar = (extra?: ReactNode) => (
    <nav className="flex h-full flex-col" aria-label="Main">
      <Link to="/" className="flex items-center gap-3 px-5 pt-5 pb-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-ink text-white">
          <Sun className="size-[18px]" strokeWidth={1.75} />
        </span>
        <span className="min-w-0">
          <span className="headline block text-[15px] font-semibold text-ink">SolarOS CRM</span>
          <span className="block truncate text-xs text-ink-muted">{me.company.name}</span>
        </span>
      </Link>
      <div className="no-scrollbar flex-1 space-y-5 overflow-y-auto overscroll-contain px-3 pb-4">
        {groups.map((g) => {
          const items = g.items.filter((i) => i.show);
          if (!items.length) return null;
          return (
            <div key={g.title} className="space-y-0.5">
              <p className="px-3.5 pb-1 text-[11px] font-semibold tracking-[0.04em] text-ink-muted uppercase">{g.title}</p>
              {items.map((i) => (
                <NavLink
                  key={i.to}
                  to={i.to}
                  end={i.end}
                  className={({ isActive }) =>
                    cx(
                      'flex items-center gap-3 rounded-full px-3.5 py-2 text-sm font-medium transition-colors [&_svg]:size-4 [&_svg]:stroke-[1.6]',
                      isActive ? 'bg-ink text-white' : 'text-ink-muted hover:bg-white/70 hover:text-ink',
                    )
                  }
                >
                  {i.icon}
                  <span className="flex-1 truncate">{i.label}</span>
                  {!!i.count && (
                    <span className="rounded-full bg-volt px-2 py-0.5 text-[11px] font-semibold text-ink tabular-nums" title={`${i.count} overdue`}>
                      {i.count}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          );
        })}
      </div>
      {extra}
      <p className="border-t border-line px-5 py-4 text-xs leading-snug text-ink-muted">POC demo · fictional data · external actions simulated</p>
    </nav>
  );

  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 border-r border-white/80 bg-white/75 backdrop-blur-2xl lg:block xl:w-64">{sidebar()}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink/40" onClick={() => setMobileOpen(false)} />
          <aside className="glass-strong absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-xl" role="dialog" aria-label="Menu">
            <button onClick={() => setMobileOpen(false)} className="absolute top-5 right-4 z-10 rounded-full p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink" aria-label="Close menu">
              <X className="size-4" />
            </button>
            {sidebar(
              <div className="space-y-3 border-t border-line px-4 py-4">
                <div className="flex items-center gap-2.5">
                  <Avatar name={me.user.name} />
                  <div className="min-w-0 flex-1 leading-tight">
                    <p className="truncate text-sm font-medium text-ink">{me.user.name}</p>
                    <p className="truncate text-xs text-ink-muted">{me.role.name}</p>
                  </div>
                  <button className="glass-chip flex size-9 items-center justify-center rounded-full text-ink" onClick={() => void logout()} aria-label="Sign out" title="Sign out">
                    <LogOut className="size-4" strokeWidth={1.6} />
                  </button>
                </div>
                {me.demoMode && <RoleSwitcher className="flex" selectClassName="w-full" />}
              </div>,
            )}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="relative z-20 flex h-14 shrink-0 items-center gap-2 border-b border-white/70 bg-white/45 px-4 backdrop-blur-2xl md:gap-3 md:px-6 lg:h-16">
          <Link to="/" className="flex items-center gap-2.5 lg:hidden">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-white">
              <Sun className="size-4" strokeWidth={1.75} />
            </span>
            <span className="headline text-[15px] font-semibold text-ink">SolarOS</span>
            <span className="rounded-full border border-white/80 bg-white/70 px-2 py-0.5 text-[11px] font-semibold tracking-[0.03em] text-ink uppercase">Demo</span>
          </Link>
          <span className="hidden items-center gap-1.5 glass-chip rounded-full px-3 py-1 text-[11px] font-semibold tracking-[0.04em] text-ink uppercase lg:inline-flex">
            <span className="size-1.5 rounded-full bg-ink" aria-hidden /> Sample data · Demo
          </span>
          <div className="flex-1" />
          {me.demoMode && <RoleSwitcher className="hidden md:flex" selectClassName="w-56 xl:w-64" />}
          <button className="relative flex size-9 items-center justify-center glass-chip rounded-full text-ink hover:bg-white/80" onClick={() => setDrawer(true)} aria-label={`Notifications, ${unread} unread`}>
            <Bell className="size-[17px]" strokeWidth={1.6} />
            {unread > 0 && <span className="absolute -top-1 -right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-ink px-1 text-[10px] font-semibold text-white tabular-nums">{unread > 99 ? '99+' : unread}</span>}
          </button>
          <div className="flex items-center gap-2.5">
            <Avatar name={me.user.name} />
            <div className="hidden leading-tight md:block">
              <p className="text-sm font-medium text-ink">{me.user.name}</p>
              <p className="text-xs text-ink-muted">{me.role.name}</p>
            </div>
          </div>
          <button className="hidden size-9 items-center justify-center glass-chip rounded-full text-ink hover:bg-white/80 lg:flex" onClick={() => void logout()} aria-label="Sign out" title="Sign out">
            <LogOut className="size-4" strokeWidth={1.6} />
          </button>
        </header>
        <main className="flex-1 overflow-y-auto px-4 pt-4 pb-28 md:px-6 md:pt-6 lg:pb-6">
          <div className="mx-auto max-w-[1440px]">
            <Suspense fallback={<Loading />}><Outlet /></Suspense>
          </div>
        </main>
      </div>
      <nav aria-label="Quick navigation" className="no-print fixed inset-x-4 bottom-4 z-30 mx-auto flex max-w-md items-center justify-around rounded-full border border-white/85 bg-white/75 px-2 py-1.5 shadow-lg backdrop-blur-2xl lg:hidden">
        {dock.map((i) => {
          const label = DOCK_LABEL[i.to] ?? i.label;
          return (
            <NavLink
              key={i.to}
              to={i.to}
              end={i.to === '/'}
              aria-label={label}
              className={({ isActive }) =>
                cx(
                  'relative flex h-10 items-center justify-center gap-1.5 rounded-full text-xs font-medium transition-colors [&_svg]:size-[17px] [&_svg]:stroke-[1.6]',
                  isActive ? 'bg-ink px-3.5 text-white' : 'w-10 text-ink-muted hover:text-ink',
                )
              }
            >
              {({ isActive }) => (
                <>
                  {i.icon}
                  {isActive && <span>{label}</span>}
                  {!isActive && !!i.count && <span className="absolute top-1 right-1 size-2 rounded-full bg-volt ring-2 ring-white" aria-hidden />}
                </>
              )}
            </NavLink>
          );
        })}
        <button
          onClick={() => setMobileOpen(true)}
          aria-label="More"
          aria-haspopup="dialog"
          className={cx('flex h-10 items-center justify-center gap-1.5 rounded-full text-xs font-medium transition-colors', inDock ? 'w-10 text-ink-muted hover:text-ink' : 'bg-ink px-3.5 text-white')}
        >
          <LayoutGrid className="size-[17px]" strokeWidth={1.6} />
          {!inDock && <span>More</span>}
        </button>
      </nav>
      <NotificationDrawer open={drawer} onClose={() => setDrawer(false)} onChange={setUnread} />
    </div>
  );
}

function RoleSwitcher({ className, selectClassName }: { className?: string; selectClassName?: string }) {
  const { me, login, logout } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const { data } = useApi<{ accounts: { name: string; email: string; role: string }[]; password: string }>('/auth/demo-accounts');
  if (!data?.accounts.length) return null;
  return (
    <label className={cx('items-center', className)}>
      <span className="sr-only">Switch demo user</span>
      <select
        className={cx('glass-chip h-9 cursor-pointer rounded-full px-3.5 text-xs font-medium text-ink focus:ring-2 focus:ring-ink/10 focus:outline-none', selectClassName)}
        value={me?.user.email}
        onChange={async (e) => {
          const email = e.target.value;
          try {
            await logout();
            await login(email, data.password);
            nav('/');
            toast.info(`Signed in as ${data.accounts.find((a) => a.email === email)?.name}`);
          } catch (err) {
            toast.error(err);
          }
        }}
      >
        {data.accounts.map((a) => (
          <option key={a.email} value={a.email}>
            {a.name} — {a.role}
          </option>
        ))}
      </select>
    </label>
  );
}

type Notif = { id: string; title: string; body: string; link: string; readAt: string | null; createdAt: string; type: string };
function NotificationDrawer({ open, onClose, onChange }: { open: boolean; onClose: () => void; onChange: (n: number) => void }) {
  const [items, setItems] = useState<Notif[] | null>(null);
  const nav = useNavigate();
  const load = () => api<{ items: Notif[]; unread: number }>('/notifications').then((r) => {
    setItems(r.items);
    onChange(r.unread);
  });
  useEffect(() => {
    if (open) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-ink/30" onClick={onClose} />
      <aside className="absolute inset-y-0 right-0 glass-strong flex w-full max-w-sm flex-col shadow-2xl" role="dialog" aria-label="Notifications">
        <div className="flex items-center justify-between border-b border-line px-4 py-4">
          <h2 className="headline text-base font-semibold">Notifications</h2>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => post('/notifications/read-all').then(load)}>
              Mark all read
            </Button>
            <button onClick={onClose} className="rounded-full p-1.5 text-ink-subtle hover:bg-surface-muted hover:text-ink" aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
          {items && !items.length && <Empty title="You're all caught up" />}
          {items?.map((n) => (
            <button
              key={n.id}
              className={cx('block w-full px-4 py-3 text-left hover:bg-slate-50', !n.readAt && 'bg-periwinkle-soft/60')}
              onClick={async () => {
                if (!n.readAt) await patch(`/notifications/${n.id}`, { read: true });
                onClose();
                nav(n.link);
              }}
            >
              <div className="flex items-start gap-2">
                {!n.readAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-ink" aria-label="Unread" />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-800">{n.title}</p>
                  {n.body && <p className="mt-0.5 text-xs text-slate-500">{n.body}</p>}
                  <p className="mt-1 text-[11px] text-slate-400">{timeAgo(n.createdAt)}</p>
                </div>
              </div>
            </button>
          ))}
        </div>
      </aside>
    </div>
  );
}
