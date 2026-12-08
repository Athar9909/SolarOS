import { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { useApi } from '../lib/api';
import { useAuth } from '../lib/app';
import { download, fmtDate, formatINR, istMonth } from '../lib/format';
import { Button, Card, Empty, ErrorBox, Loading, PageHeader, StatusBadge, Tabs } from '../components/ui';
import { Meter } from '../components/charts';
import { RangePicker, type Range } from './Overview';

type Tab = 'summary' | 'sources' | 'employees' | 'finance';

export function ReportsPage() {
  const { can } = useAuth();
  const m = istMonth(0);
  const [range, setRange] = useState<Range>({ from: m.from, to: m.to });
  const [tab, setTab] = useState<Tab>('summary');
  const q = `from=${range.from}&to=${range.to}`;
  const ov = useApi<any>(`/reports/overview?${q}`);
  const fin = useApi<any>(can('payments', 'read') ? `/reports/finance?${q}` : null);
  const k = ov.data?.kpis;
  return (
    <div>
      <PageHeader
        title="Reports"
        subtitle={`Asia/Kolkata calendar boundaries · ${fmtDate(range.from)} – ${fmtDate(range.to)} · sample data, scoped to your role`}
        actions={
          <>
            <RangePicker value={range} onChange={setRange} />
            {can('reports', 'export') && (
              <Button icon={<Download className="size-4" />} onClick={() => download(`/api/v1/reports/export?type=${tab}&${q}`)}>
                Export CSV
              </Button>
            )}
            <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
              Print
            </Button>
          </>
        }
      />
      <div className="no-print">
        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'summary', label: 'Monthly summary' },
            { key: 'sources', label: 'By source', hidden: !ov.data?.view.sales },
            { key: 'employees', label: 'By employee', hidden: !ov.data?.view.sales },
            { key: 'finance', label: 'Finance', hidden: !can('payments', 'read') },
          ]}
        />
      </div>
      <div className="mt-5">
        <ErrorBox error={ov.error} onRetry={ov.reload} />
        {ov.loading && !ov.data && <Loading />}
        {k && tab === 'summary' && (
          <Card title="Summary" subtitle="Definitions follow the agreed reporting rules (spec §13)" padded={false}>
            <table className="w-full">
              <tbody className="divide-y divide-slate-100">
                {[
                  ['New leads', k.newLeads, 'Distinct leads created in the period'],
                  ['Won from this cohort', k.won, 'Leads created in the period that are now WON'],
                  ['Cohort conversion', `${k.conversionPct}%`, 'WON ÷ cohort leads (0 when no leads)'],
                  ['Booked sales', formatINR(k.bookedSalesPaise), 'Accepted order totals by conversion date'],
                  ...(ov.data.view.finance
                    ? [
                        ['Invoiced', formatINR(k.invoicedPaise), 'Issued, non-void invoices by issue date'],
                        ['Collections', formatINR(k.collectionsPaise), 'Confirmed payments net of reversals, by payment date (not revenue)'],
                        ['Outstanding', formatINR(k.outstandingPaise), `Unpaid balance of issued invoices as of ${fmtDate(range.to)}`],
                      ]
                    : []),
                  ['Open leads (now)', k.openLeads, 'Current workload'],
                  ['Unassigned (now)', k.unassigned, 'Waiting in the unassigned queue'],
                  ['First-contact SLA overdue (now)', k.slaOverdue, 'Assigned, not contacted within business-hours SLA'],
                  ['Overdue follow-ups (now)', k.overdueFollowUps, 'Pending past due time'],
                  ['Installation backlog (now)', k.installationBacklog, 'Open orders not yet handed over'],
                ].map(([a, b, c]) => (
                  <tr key={a as string}>
                    <td className="td font-medium">{a}</td>
                    <td className="td text-right text-base font-semibold tabular-nums">{b}</td>
                    <td className="td text-xs text-slate-500">{c}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
        {ov.data && tab === 'sources' && (
          <Card title="Source performance" subtitle="First acquisition source; repeat enquiries from other sources shown separately" padded={false}>
            {ov.data.sources.length ? (
              <table className="w-full">
                <thead className="bg-slate-50">
                  <tr>
                    {['Source', 'New leads', 'Contacted', 'Qualified', 'Quoted', 'Won', 'Lost', 'Conversion', 'Repeat enquiries', 'Booked'].map((h) => (
                      <th key={h} className="th">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ov.data.sources.map((s: any) => (
                    <tr key={s.source}>
                      <td className="td font-medium">{s.label}</td>
                      {[s.leads, s.contacted, s.qualified, s.quoted, s.won, s.lost].map((v, i) => (
                        <td key={i} className="td tabular-nums">
                          {v}
                        </td>
                      ))}
                      <td className="td">
                        <Meter pct={s.leads ? Math.round((s.won / s.leads) * 1000) / 10 : 0} />
                      </td>
                      <td className="td tabular-nums">{s.repeatTouchpoints}</td>
                      <td className="td tabular-nums">{formatINR(s.bookedPaise, { whole: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty title="No leads in this period" />
            )}
          </Card>
        )}
        {ov.data && tab === 'employees' && (
          <Card title="Employee performance" subtitle="Sales credit = owner at conversion; workload = current owner; targets are illustrative" padded={false}>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-slate-50">
                  <tr>
                    {['Employee', 'Assigned', 'Active now', 'Contacted', 'Won', 'Lost', 'Conversion', 'Booked', 'Target', 'Attainment', 'Overdue follow-ups'].map((h) => (
                      <th key={h} className="th">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ov.data.employees.map((e: any) => (
                    <tr key={e.id}>
                      <td className="td font-medium">
                        {e.name} <span className="text-xs font-normal text-slate-400">{e.employeeCode}</span>
                      </td>
                      {[e.assigned, e.activeLeads, e.contacted, e.won, e.lost].map((v, i) => (
                        <td key={i} className="td tabular-nums">
                          {v}
                        </td>
                      ))}
                      <td className="td tabular-nums">{e.conversionPct}%</td>
                      <td className="td tabular-nums">{formatINR(e.bookedPaise, { whole: true })}</td>
                      <td className="td tabular-nums">{formatINR(e.targetPaise, { whole: true })}</td>
                      <td className="td">
                        <Meter pct={e.attainmentPct} />
                      </td>
                      <td className="td tabular-nums">{e.overdueFollowUps}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
        {tab === 'finance' && (
          <>
            <ErrorBox error={fin.error} />
            {fin.data && (
              <div className="space-y-5">
                <Card title="Collections by method (period)">
                  {Object.keys(fin.data.collectionsByMethod).length ? (
                    <div className="flex flex-wrap gap-6">
                      {Object.entries(fin.data.collectionsByMethod).map(([m, v]) => (
                        <div key={m}>
                          <p className="text-xs text-slate-500">{m}</p>
                          <p className="text-lg font-semibold tabular-nums">{formatINR(v as number, { whole: true })}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">No confirmed collections in this period.</p>
                  )}
                </Card>
                <Card title="Order ledger (all orders in scope)" padded={false}>
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead className="bg-slate-50">
                        <tr>
                          {['Order', 'Customer', 'Won on', 'Installation', 'Value', 'Invoice', 'Paid', 'Balance', 'Status'].map((h) => (
                            <th key={h} className="th">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {fin.data.orders.map((o: any) => (
                          <tr key={o.orderNo}>
                            <td className="td font-medium">{o.orderNo}</td>
                            <td className="td">{o.customer}</td>
                            <td className="td">{fmtDate(o.convertedOn)}</td>
                            <td className="td">
                              <StatusBadge status={o.projectStatus} />
                            </td>
                            <td className="td tabular-nums">{formatINR(o.totalPaise, { whole: true })}</td>
                            <td className="td">{o.invoiceNo ?? <span className="text-slate-400">draft</span>}</td>
                            <td className="td tabular-nums">{formatINR(o.paidPaise, { whole: true })}</td>
                            <td className="td tabular-nums">{formatINR(o.balancePaise, { whole: true })}</td>
                            <td className="td">
                              <StatusBadge status={o.status} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
