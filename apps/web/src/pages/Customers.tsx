import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { DOC_CATEGORY_LABELS, type DocCategory } from '@solar/shared';
import { useApi } from '../lib/api';
import { fmtDate, formatINR } from '../lib/format';
import { Card, Empty, ErrorBox, KV, Loading, PageHeader, RowActions, StageBadge, StatusBadge, ViewButton } from '../components/ui';

export function CustomersPage() {
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useApi<any>(`/customers${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  return (
    <div>
      <PageHeader title="Customers" subtitle="Created automatically when a quotation is accepted." />
      <Card padded={false}>
        <div className="border-b border-slate-100 p-3">
          <div className="relative max-w-sm">
            <Search className="absolute top-2.5 left-2.5 size-4 text-slate-400" />
            <input className="input pl-8" placeholder="Search customers…" onKeyDown={(e) => e.key === 'Enter' && setQ((e.target as HTMLInputElement).value)} aria-label="Search customers" />
          </div>
        </div>
        <ErrorBox error={error} onRetry={reload} />
        {loading && !data && <Loading />}
        {data &&
          (data.items.length ? (
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  {['Customer', 'Contact', 'City', 'Orders', 'Open', 'Order value', 'Since'].map((h) => (
                    <th key={h} className="th">
                      {h}
                    </th>
                  ))}
                  <th className="th text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((c: any) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="td">
                      <Link to={`/customers/${c.id}`} className="font-medium text-ink row-link">
                        {c.name}
                      </Link>
                      <p className="text-xs text-slate-500">{c.customerNo}</p>
                    </td>
                    <td className="td text-slate-600">{c.phone ?? c.email}</td>
                    <td className="td">{c.city}</td>
                    <td className="td tabular-nums">{c.orderCount}</td>
                    <td className="td tabular-nums">{c.openOrders}</td>
                    <td className="td tabular-nums">{formatINR(c.totalPaise, { whole: true })}</td>
                    <td className="td text-slate-500">{fmtDate(c.createdAt)}</td>
                    <td className="td">
                      <RowActions>
                        <ViewButton to={`/customers/${c.id}`} />
                      </RowActions>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty title="No customers yet" hint="Accept a quotation to convert a lead into a customer." />
          ))}
      </Card>
    </div>
  );
}

export function CustomerDetailPage() {
  const { id } = useParams();
  const { data, error, loading, reload } = useApi<any>(`/customers/${id}`);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading || !data) return <Loading />;
  const c = data.customer;
  return (
    <div className="space-y-5">
      <PageHeader title={c.name} subtitle={`${c.customerNo} · ${[c.address, c.city, c.postalCode].filter(Boolean).join(', ')}`} />
      <Card title="Contact">
        <dl className="grid gap-4 sm:grid-cols-4">
          <KV label="Phone">{c.phone}</KV>
          <KV label="Email">{c.email}</KV>
          <KV label="City">{c.city}</KV>
          <KV label="Customer since">{fmtDate(c.createdAt)}</KV>
        </dl>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Linked leads / opportunities" padded={false}>
          <ul className="divide-y divide-slate-100">
            {data.leads.map((l: any) => (
              <li key={l.id} className="flex items-center justify-between px-5 py-3">
                <Link to={`/leads/${l.id}`} className="text-sm font-medium row-link">
                  {l.leadNo} · {l.requirementKw ?? '?'} kW
                </Link>
                <StageBadge stage={l.stage} />
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Orders" padded={false}>
          {data.orders.length ? (
            <ul className="divide-y divide-slate-100">
              {data.orders.map((o: any) => (
                <li key={o.id} className="flex items-center justify-between gap-2 px-5 py-3">
                  <Link to={`/orders/${o.id}`} className="text-sm font-medium row-link">
                    {o.orderNo} · {o.capacityKw} kW · {formatINR(o.totalPaise, { whole: true })}
                  </Link>
                  <span className="flex gap-1">
                    <StatusBadge status={o.projectStatus} />
                    <StatusBadge status={o.status} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No orders" />
          )}
        </Card>
        <Card title="Invoices & payments" padded={false}>
          {data.invoices.length ? (
            <ul className="divide-y divide-slate-100">
              {data.invoices.map((i: any) => (
                <li key={i.id} className="flex items-center justify-between px-5 py-3 text-sm">
                  <Link to={`/invoices/${i.id}`} className="font-medium row-link">
                    {i.invoiceNo ?? 'Draft invoice'} · {formatINR(i.totalPaise)}
                  </Link>
                  <StatusBadge status={i.status} />
                </li>
              ))}
              {data.payments.map((p: any) => (
                <li key={p.id} className="flex items-center justify-between px-5 py-2 text-xs text-slate-600">
                  <span>
                    {p.paymentNo} · {p.method} · {fmtDate(p.paidOn)}
                  </span>
                  <span className="flex items-center gap-2">
                    {formatINR(p.amountPaise)} <StatusBadge status={p.status} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No financial records visible" />
          )}
        </Card>
        <Card title="Documents & warranty" padded={false}>
          <ul className="divide-y divide-slate-100">
            {data.documents.map((d: any) => (
              <li key={d.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                <a className="row-link" href={`/api/v1/documents/${d.id}/download?inline=1`} target="_blank" rel="noreferrer">
                  {DOC_CATEGORY_LABELS[d.category as DocCategory]} (v{d.currentVersion})
                </a>
                <StatusBadge status={d.status} />
              </li>
            ))}
            {data.warranties.map((w: any) => (
              <li key={w.id} className="px-5 py-3 text-sm">
                <p className="font-medium text-ink">
                  Warranty {fmtDate(w.startDate)} – {fmtDate(w.endDate)}
                </p>
                <p className="text-xs text-slate-500">{w.equipment.join(' · ')}</p>
              </li>
            ))}
          </ul>
          {!data.documents.length && !data.warranties.length && <Empty title="No documents" />}
        </Card>
      </div>
    </div>
  );
}
