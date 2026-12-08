import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Clock, Loader2, Play } from 'lucide-react';
import { STAGE_LABELS, type LeadStage } from '@solar/shared';
import { post, useApi } from '../lib/api';
import { useAuth } from '../lib/app';
import { fmtDate, formatINR, formatINRCompact, initials, istMonth, istToday, timeAgo } from '../lib/format';
import { ColumnChart, Meter, PillRows } from '../components/charts';
import { Avatar, Card, cx, Empty, ErrorBox, Loading, Stat, SwipeDeck, useAction, useIsPhone } from '../components/ui';

export type Range = { from: string; to: string };

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const presets = [
    { label: 'This month', short: 'This month', r: istMonth(0) },
    { label: 'Last month', short: 'Last month', r: istMonth(-1) },
    { label: 'Last 30 days', short: '30d', r: { from: istToday(-29), to: istToday() } },
    { label: 'Last 90 days', short: '90d', r: { from: istToday(-89), to: istToday() } },
  ];
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <div role="group" aria-label="Period" className="glass-chip no-scrollbar inline-flex max-w-full gap-1 overflow-x-auto rounded-full p-1">
        {presets.map((p) => {
          const active = p.r.from === value.from && p.r.to === value.to;
          return (
            <button
              key={p.label}
              aria-pressed={active}
              aria-label={p.label}
              onClick={() => onChange({ from: p.r.from, to: p.r.to })}
              className={cx('shrink-0 rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors sm:px-3.5 sm:py-1.5', active ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink')}
            >
              <span className="sm:hidden">{p.short}</span>
              <span className="hidden sm:inline">{p.label}</span>
            </button>
          );
        })}
      </div>
      <div className="glass-chip hidden items-center gap-1 rounded-full px-3 py-1 sm:inline-flex">
        <input type="date" aria-label="From date" className="w-[7.5rem] bg-transparent font-mono text-xs text-ink focus:outline-none" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} />
        <span className="text-xs text-ink-muted">to</span>
        <input type="date" aria-label="To date" className="w-[7.5rem] bg-transparent font-mono text-xs text-ink focus:outline-none" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} />
      </div>
    </div>
  );
}

function greeting() {
  const h = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function OverviewPage() {
  const { me, can } = useAuth();
  const m = istMonth(0);
  const [range, setRange] = useState<Range>({ from: m.from, to: m.to });
  const { data, error, loading, reload } = useApi<any>(`/reports/overview?from=${range.from}&to=${range.to}`);
  const { busy, run } = useAction();
  const q = `from=${range.from}&to=${range.to}`;
  const k = data?.kpis;
  const alerts: { n: number; text: string; to: string }[] = k && data.view.sales
    ? [
        { n: k.unassigned, text: `${k.unassigned} unassigned`, to: '/leads?ownerId=unassigned' },
        { n: k.slaOverdue, text: `${k.slaOverdue} SLA overdue`, to: '/leads?sla=overdue' },
        { n: k.needsRedistribution, text: `${k.needsRedistribution} to redistribute`, to: '/leads?redistribute=1' },
      ].filter((a) => a.n > 0)
    : [];
  const scopeWord = me?.role.key === 'SALES' ? 'Your numbers' : me?.role.key === 'MANAGER' ? 'Team numbers' : 'Business numbers';

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <div className="flex w-full min-w-0 items-center gap-3 sm:w-auto">
          <span className="headline hidden size-14 shrink-0 items-center justify-center rounded-full bg-ink text-base font-semibold text-white sm:flex" aria-hidden>
            {initials(me?.user.name ?? '')}
          </span>
          <div className={cx('flex min-w-0 flex-1 items-center justify-between gap-3 rounded-3xl px-4 py-3.5 sm:flex-initial sm:rounded-[28px] sm:px-6 sm:py-3', alerts.length ? 'border border-white/70 bg-volt/85 shadow-md backdrop-blur-xl' : 'glass-chip')}>
            <div className="min-w-0">
            <h1 className="headline text-[22px] leading-7 font-bold text-ink sm:text-[26px] sm:leading-8">
              {greeting()}, {me?.user.name.split(' ')[0]}
            </h1>
            <p className="text-xs text-ink/80 tabular-nums">
              <span className={cx(alerts.length > 0 && 'hidden sm:inline')}>
                {scopeWord} · {fmtDate(range.from)} – {fmtDate(range.to)}
              </span>
              {alerts.map((a, i) => (
                <span key={a.to}>
                  <span className={cx(i === 0 && 'hidden sm:inline')}>{' · '}</span>
                  <Link to={a.to} className="font-semibold text-ink underline decoration-ink/30 underline-offset-2 hover:decoration-ink">
                    {a.text}
                  </Link>
                </span>
              ))}
            </p>
            </div>
            {alerts.length > 0 && (
              <Link to={alerts[0].to} aria-label={`Review: ${alerts[0].text}`} className="flex size-9 shrink-0 items-center justify-center rounded-full bg-ink text-white sm:hidden">
                <ArrowUpRight className="size-4" />
              </Link>
            )}
          </div>
        </div>
        <div className="no-print flex w-full min-w-0 items-center justify-between gap-2 sm:w-auto sm:flex-wrap sm:justify-start">
          <RangePicker value={range} onChange={setRange} />
          {can('leads', 'assign') && (
            <button
              disabled={busy === 'jobs'}
              onClick={() => run('jobs', () => post('/system/run-jobs'), (r: any) => `Automation ran: ${r.slaBreaches} SLA breach(es), ${r.overdueFollowUps} overdue follow-up(s), ${r.quotesExpired} quote(s) expired`).then(reload)}
              aria-label="Run automation checks"
              title="Run automation checks"
              className="glass-chip inline-flex shrink-0 items-center gap-2.5 rounded-full p-1 text-xs font-medium text-ink hover:bg-white/80 disabled:opacity-50 sm:py-1 sm:pr-1 sm:pl-4"
            >
              <span className="hidden sm:inline">Run automation checks</span>
              <span className="flex size-7 items-center justify-center rounded-full bg-ink text-white" aria-hidden>
                {busy === 'jobs' ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3 fill-current" />}
              </span>
            </button>
          )}
        </div>
      </section>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && <Dashboard data={data} q={q} />}
    </div>
  );
}

type Kpi = { id: string; row: 1 | 2; node: ReactNode };

function Dashboard({ data, q }: { data: any; q: string }) {
  const phone = useIsPhone();
  const k = data.kpis;
  const sales = data.view.sales;
  const fin = data.view.finance;
  const openStages = data.stageCounts.filter((s: any) => !['WON', 'LOST'].includes(s.stage));
  const active = openStages.reduce((a: number, s: any) => a + s.count, 0);
  // Only days that have happened: a "this month" range otherwise plots the rest of the month as zeros.
  const today = istToday();
  const days = data.trend.filter((t: any) => t.date <= today);
  const totalNew = days.reduce((a: number, t: any) => a + t.leads, 0);
  const perDay = days.length ? Math.round((totalNew / days.length) * 10) / 10 : 0;
  const shortDate = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

  // Listed in phone priority order; `row` places each tile on the desktop grid.
  const kpis: Kpi[] = [
    sales && { id: 'new', row: 1, node: <Stat label="New leads" value={k.newLeads} hint="Created in period" to={`/leads?${q}`} /> },
    sales && { id: 'sla', row: 1, node: <Stat label="SLA overdue" value={k.slaOverdue} hint={phone ? 'Missed first-contact SLA' : 'Not contacted within SLA'} to="/leads?sla=overdue" tone={k.slaOverdue ? 'bad' : undefined} icon={k.slaOverdue ? <Clock /> : undefined} /> },
    (fin || sales) && { id: 'booked', row: 2, node: <Stat highlight label="Booked sales" value={formatINRCompact(k.bookedSalesPaise)} hint={`${k.bookedOrders} order${k.bookedOrders === 1 ? '' : 's'} accepted`} to="/orders" /> },
    fin && { id: 'collections', row: 2, node: <Stat label="Collections" value={formatINRCompact(k.collectionsPaise)} hint={phone ? 'Confirmed, net' : 'Confirmed, net of reversals'} to="/payments?status=CONFIRMED" /> },
    sales && { id: 'unassigned', row: 1, node: <Stat label="Unassigned" value={k.unassigned} hint={phone ? `${k.assigned} open assigned` : `${k.assigned} open leads assigned`} to="/leads?ownerId=unassigned" /> },
    sales && { id: 'followups', row: 1, node: <Stat label={phone ? 'Follow-ups due' : 'Overdue follow-ups'} value={k.overdueFollowUps} hint="Pending past due time" to="/follow-ups?tab=overdue" /> },
    fin && { id: 'outstanding', row: 2, node: <Stat label="Outstanding" value={formatINRCompact(k.outstandingPaise)} hint={`Unpaid as of ${fmtDate(data.range.to)}`} to="/invoices?outstanding=1" /> },
    (fin || sales) && { id: 'backlog', row: 2, node: <Stat label={phone ? 'Install backlog' : 'Installation backlog'} value={k.installationBacklog} hint={phone ? 'Open orders' : 'Open orders not handed over'} to="/orders?backlog=1" /> },
    sales && { id: 'conversion', row: 1, node: <Stat label="Cohort conversion" value={`${k.conversionPct}%`} hint={`${k.won} won of ${k.newLeads} new`} to={`/leads?won=1&${q}`} /> },
    fin && { id: 'invoiced', row: 2, node: <Stat label="Invoiced" value={formatINRCompact(k.invoicedPaise)} hint="Issued, non-void" to="/invoices" /> },
    fin && k.pendingPayments > 0 && { id: 'pending', row: 2, node: <Stat label="Payments to confirm" value={k.pendingPayments} hint="Recorded, awaiting finance" to="/payments?status=PENDING" tone="warn" /> },
  ].filter(Boolean) as Kpi[];
  const DESKTOP_ORDER = ['new', 'unassigned', 'sla', 'followups', 'conversion', 'booked', 'invoiced', 'collections', 'outstanding', 'backlog', 'pending'];
  const byDesktop = (a: Kpi, b: Kpi) => DESKTOP_ORDER.indexOf(a.id) - DESKTOP_ORDER.indexOf(b.id);
  const pages: Kpi[][] = [];
  for (let i = 0; i < kpis.length; i += 4) pages.push(kpis.slice(i, i + 4));

  const stageRows = openStages.map((s: any) => ({ key: s.stage, label: STAGE_LABELS[s.stage as LeadStage], value: s.count, to: `/leads?stage=${s.stage}` }));
  const activeBadge = <span className="rounded-full bg-periwinkle-soft px-3 py-1 text-xs font-medium text-ink tabular-nums">{active} active</span>;
  const trend = days.map((t: any) => ({ key: t.date, label: fmtDate(t.date), short: shortDate(t.date), value: t.leads }));
  const trendSummary = `${totalNew} lead${totalNew === 1 ? '' : 's'} · ${perDay} a day`;

  return (
    <div className="space-y-4">
      {phone ? (
        <>
          {pages.length > 0 && (
            <SwipeDeck
              label="Key metrics"
              tabs={pages.map((p, i) => (i === 0 ? 'Key metrics' : i === 1 ? `Operations (${p.length})` : `More (${p.length})`))}
              slides={pages.map((p, i) => (
                <div key={i} className="grid grid-cols-2 items-stretch gap-3">
                  {p.map((x) => <div key={x.id}>{x.node}</div>)}
                </div>
              ))}
            />
          )}
          {sales && (
            <SwipeDeck
              label="Analytics"
              tabs={['Daily leads', 'Pipeline']}
              slides={[
                <Card key="trend" title="New leads per day" subtitle={trendSummary} actions={<span className="rounded-full bg-white/80 px-2.5 py-1 text-[11px] font-semibold text-ink tabular-nums">{totalNew} total</span>}>
                  {trend.length ? <ColumnChart height={176} label="New leads per day" data={trend} /> : <Empty title="This period hasn't started yet" />}
                </Card>,
                <Card key="pipe" title="Pipeline by stage" subtitle="Open leads, current stage" actions={activeBadge}>
                  {openStages.length ? (
                    <ul className="grid grid-cols-2 gap-2">
                      {stageRows.map((r: any) => (
                        <li key={r.key}>
                          <Link to={r.to} className="flex items-center justify-between gap-2 rounded-2xl bg-white/75 px-3 py-2.5 text-xs font-medium hover:bg-white">
                            <span className="truncate text-ink">{r.label}</span>
                            <span className="text-ink-muted tabular-nums">{r.value}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <Empty title="No open leads" />
                  )}
                </Card>,
              ]}
            />
          )}
        </>
      ) : (
        <>
          {[1, 2].map((row) => {
            const tiles = kpis.filter((x) => x.row === row).sort(byDesktop);
            return tiles.length ? (
              <div key={row} className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
                {tiles.map((x) => <div key={x.id}>{x.node}</div>)}
              </div>
            ) : null;
          })}
          {sales && (
            <div className="grid gap-4 lg:grid-cols-12">
              <Card title="New leads per day" subtitle={`Created per day (IST) · ${trendSummary}`} className="flex flex-col lg:col-span-7" bodyClassName="flex-1" actions={<CircleLink to={`/leads?${q}`} label="View leads" />}>
                {trend.length ? <ColumnChart fill height={220} label="New leads per day" data={trend} /> : <Empty title="This period hasn't started yet" />}
              </Card>
              <Card title="Pipeline by stage" subtitle="Open leads in your scope, current stage" className="lg:col-span-5" actions={activeBadge}>
                {openStages.length ? <PillRows unit={['lead', 'leads']} rows={stageRows} /> : <Empty title="No open leads" />}
              </Card>
            </div>
          )}
        </>
      )}

      {sales && (
        <Card title="Source funnel" subtitle="Attributed to first acquisition source · repeat enquiries counted separately" padded={false} actions={<CircleLink to="/reports" label="Full report" />}>
          {data.sources.length ? (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-slate-50">
                  <tr>
                    {['Source', 'Leads', 'Contacted', 'Qualified', 'Quoted', 'Won', 'Conversion', 'Repeat enquiries', 'Booked'].map((h) => (
                      <th key={h} className="th">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.sources.map((s: any) => (
                    <tr key={s.source}>
                      <td className="td font-medium">
                        <Link to={`/leads?source=${s.source}&${q}`} className="row-link">
                          {s.label}
                        </Link>
                      </td>
                      <td className="td tabular-nums">{s.leads}</td>
                      <td className="td tabular-nums">{s.contacted}</td>
                      <td className="td tabular-nums">{s.qualified}</td>
                      <td className="td tabular-nums">{s.quoted}</td>
                      <td className="td tabular-nums">{s.won}</td>
                      <td className="td">
                        <Meter pct={s.leads ? Math.round((s.won / s.leads) * 1000) / 10 : 0} />
                      </td>
                      <td className="td tabular-nums">{s.repeatTouchpoints}</td>
                      <td className="td tabular-nums">{formatINR(s.bookedPaise, { whole: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No leads in this period" hint="Try a wider date range or simulate a lead from Integrations." />
          )}
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-5">
        {sales && (
          <Card title="Employee leaderboard" subtitle="Sales credit = owner at conversion · workload = current owner" className="lg:col-span-3" padded={false}>
            {data.employees.length ? (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-slate-50">
                    <tr>
                      {['Employee', 'Assigned', 'Active', 'Won', 'Booked', 'Target', 'Overdue'].map((h) => (
                        <th key={h} className="th">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.employees.map((e: any) => (
                      <tr key={e.id}>
                        <td className="td">
                          <div className="flex items-center gap-2">
                            <Avatar name={e.name} size="sm" />
                            <div>
                              <p className="font-medium text-ink">{e.name}</p>
                              {!e.acceptingLeads && <p className="text-[11px] text-amber-700">Not accepting leads</p>}
                            </div>
                          </div>
                        </td>
                        <td className="td tabular-nums">{e.assigned}</td>
                        <td className="td tabular-nums">{e.activeLeads}</td>
                        <td className="td tabular-nums">{e.won}</td>
                        <td className="td tabular-nums">{formatINRCompact(e.bookedPaise)}</td>
                        <td className="td">
                          <Meter pct={e.attainmentPct} />
                        </td>
                        <td className={`td tabular-nums ${e.overdueFollowUps ? 'font-medium text-amber-700' : ''}`}>{e.overdueFollowUps}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No sales employees in scope" />
            )}
          </Card>
        )}
        <Card title="Recent activity" className={sales ? 'lg:col-span-2' : 'lg:col-span-5'} padded={false}>
          {data.recent.length ? (
            <ul className="divide-y divide-slate-100">
              {data.recent.map((a: any) => (
                <li key={a.id} className="px-5 py-2.5">
                  <Link to={a.leadId ? `/leads/${a.leadId}` : '#'} className="block rounded-lg hover:[&_p:first-child]:underline">
                    <p className="truncate text-sm text-slate-800">{a.title}</p>
                    <p className="truncate text-xs text-slate-500">
                      {a.leadName} · {a.actorName} · {timeAgo(a.createdAt)}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No activity yet" />
          )}
        </Card>
      </div>
    </div>
  );
}

function CircleLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} aria-label={label} title={label} className="flex size-9 items-center justify-center rounded-full bg-ink text-white hover:bg-ink/85">
      <ArrowUpRight className="size-4" />
    </Link>
  );
}
