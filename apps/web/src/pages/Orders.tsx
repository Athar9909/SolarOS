import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, Columns3, FileDown, List, ShieldCheck } from 'lucide-react';
import { PROJECT_STATUS_LABELS, PROJECT_STATUSES, type ProjectStatus } from '@solar/shared';
import { patch, post, useApi } from '../lib/api';
import { useAuth, useToast } from '../lib/app';
import { fmtDate, fmtDateTime, formatINR } from '../lib/format';
import { Badge, Button, Card, cx, DangerButton, Empty, ErrorBox, Field, KV, Loading, PageHeader, ReasonModal, RowActions, StatusBadge, useAction, ViewButton } from '../components/ui';
import { useDirectory } from './Leads';
import { RecordPaymentModal, PaymentRows } from './Finance';

export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<'board' | 'list'>('board');
  const backlog = params.get('backlog') === '1';
  const status = params.get('status') ?? '';
  const { data, error, loading, reload } = useApi<any>(`/orders?${backlog ? 'backlog=1' : ''}${status ? `&status=${status}` : ''}`);
  const { can } = useAuth();
  const { run } = useAction();
  const [cancelling, setCancelling] = useState<any>(null);
  return (
    <div>
      <PageHeader
        title="Orders & installations"
        subtitle="Sales, finance and installation progress are tracked independently. An order closes only when handed over, documents are approved and the balance is zero."
        actions={
          <>
            <select className="input w-auto" value={backlog ? 'backlog' : status} onChange={(e) => setParams(e.target.value === 'backlog' ? { backlog: '1' } : e.target.value ? { status: e.target.value } : {})} aria-label="Filter orders">
              <option value="">All orders</option>
              <option value="backlog">Installation backlog</option>
              <option value="OPEN">Open</option>
              <option value="CLOSED">Closed</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
            <div className="glass-chip flex rounded-full p-1">
              <button className={cx('rounded-full p-1.5', view === 'board' ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink')} onClick={() => setView('board')} aria-label="Board view">
                <Columns3 className="size-4" />
              </button>
              <button className={cx('rounded-full p-1.5', view === 'list' ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink')} onClick={() => setView('list')} aria-label="List view">
                <List className="size-4" />
              </button>
            </div>
          </>
        }
      />
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && !data.items.length && (
        <Card>
          <Empty title="No orders yet" hint="Orders are created when a customer accepts a quotation." />
        </Card>
      )}
      {data && data.items.length > 0 && view === 'board' && (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {PROJECT_STATUSES.map((s) => {
            const rows = data.items.filter((o: any) => o.projectStatus === s && o.status !== 'CANCELLED');
            return (
              <div key={s} className="w-72 shrink-0 glass-chip rounded-[var(--radius-card)] p-2">
                <div className="mb-2 flex items-center justify-between px-1">
                  <span className="text-sm font-medium text-slate-700">{PROJECT_STATUS_LABELS[s]}</span>
                  <span className="text-xs text-slate-500">{rows.length}</span>
                </div>
                <div className="space-y-2">
                  {rows.map((o: any) => (
                    <Link key={o.id} to={`/orders/${o.id}`} className="block rounded-2xl bg-white/75 p-3 shadow-sm hover:shadow-[0_0_0_2px_var(--color-ink)]">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-medium text-slate-800">{o.customerName}</p>
                        {o.status === 'CLOSED' ? <Badge tone="green">Closed</Badge> : <StatusBadge status={o.settlement} />}
                      </div>
                      <p className="text-xs text-slate-500">
                        {o.orderNo} · {o.capacityKw} kW · {o.city}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        {formatINR(o.totalPaise, { whole: true })}
                        {o.balancePaise > 0 && o.status === 'OPEN' && <span className="text-amber-700"> · due {formatINR(o.balancePaise, { whole: true })}</span>}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-400">
                        {o.installerName ? `Installer: ${o.installerName}` : 'No installer'}
                        {o.scheduledDate && ` · ${fmtDate(o.scheduledDate)}`}
                      </p>
                    </Link>
                  ))}
                  {!rows.length && <p className="py-4 text-center text-xs text-slate-400">Empty</p>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {data && data.items.length > 0 && view === 'list' && (
        <Card padded={false}>
          <table className="w-full">
            <thead className="bg-slate-50">
              <tr>
                {['Order', 'Customer', 'Sales owner', 'Value', 'Balance', 'Installation', 'Status'].map((h) => (
                  <th key={h} className="th">
                    {h}
                  </th>
                ))}
                <th className="th text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((o: any) => (
                <tr key={o.id}>
                  <td className="td">
                    <Link to={`/orders/${o.id}`} className="font-medium row-link">
                      {o.orderNo}
                    </Link>
                    <p className="text-xs text-slate-500">{fmtDate(o.convertedAt)}</p>
                  </td>
                  <td className="td">{o.customerName}</td>
                  <td className="td">{o.salesOwnerName}</td>
                  <td className="td tabular-nums">{formatINR(o.totalPaise, { whole: true })}</td>
                  <td className="td tabular-nums">{formatINR(o.balancePaise, { whole: true })}</td>
                  <td className="td">
                    <StatusBadge status={o.projectStatus} />
                  </td>
                  <td className="td">
                    <StatusBadge status={o.status} />
                  </td>
                  <td className="td">
                    <RowActions>
                      <ViewButton to={`/orders/${o.id}`} />
                      {o.status === 'OPEN' && can('orders', 'cancel') && <DangerButton kind="cancel" onClick={() => setCancelling(o)} />}
                    </RowActions>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <ReasonModal
        open={!!cancelling}
        title={`Cancel order ${cancelling?.orderNo ?? ''}`}
        confirmLabel="Cancel order"
        danger
        onClose={() => setCancelling(null)}
        onConfirm={async (reason) => {
          await run('cancel', () => post(`/orders/${cancelling.id}/cancel`, { reason }), 'Order cancelled — finance notified');
          setCancelling(null);
          reload();
        }}
      >
        <p className="mb-3 text-sm text-ink-muted">Orders are cancelled, not deleted, so the quotation, invoices and payments stay traceable. Finance is notified to review any refund.</p>
      </ReasonModal>
    </div>
  );
}

export function OrderDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any>(`/orders/${id}`);
  const { data: dir } = useDirectory();
  const { busy, run } = useAction();
  const [form, setForm] = useState<any>(null);
  const [pay, setPay] = useState<any>(null);
  const [cancel, setCancel] = useState(false);
  useEffect(() => {
    if (data) {
      const o = data.order;
      setForm({ installerId: o.installerId ?? '', scheduledDate: o.scheduledDate ?? '', installationNotes: o.installationNotes, netMeteringRef: o.netMeteringRef, subsidyRef: o.subsidyRef, checklist: { ...o.checklist } });
    }
  }, [data]);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if ((loading && !data) || !form) return <Loading />;
  const { order: o, permissions: p, lead } = data;
  const open = o.status === 'OPEN';
  const idx = PROJECT_STATUSES.indexOf(o.projectStatus);
  const next = PROJECT_STATUSES[idx + 1] as ProjectStatus | undefined;
  const invoice = data.invoices.find((i: any) => i.status === 'ISSUED') ?? data.invoices.find((i: any) => i.status === 'DRAFT');
  const save = (extra: any = {}, msg = 'Installation updated') =>
    run('save', () => patch(`/orders/${o.id}/installation`, { ...(p.assignInstaller ? { installerId: form.installerId || null, scheduledDate: form.scheduledDate || null } : {}), installationNotes: form.installationNotes, netMeteringRef: form.netMeteringRef, subsidyRef: form.subsidyRef, checklist: form.checklist, ...extra }), msg).then(reload);

  return (
    <div>
      <button onClick={() => nav(-1)} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="size-4" /> Back
      </button>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            Order {o.orderNo} <StatusBadge status={o.status} /> <StatusBadge status={o.projectStatus} />
          </span>
        }
        subtitle={
          <>
            <Link className="link" to={`/leads/${lead.id}`}>
              {o.customerName}
            </Link>{' '}
            · {o.capacityKw} kW · quote {o.quoteNo} v{o.quoteVersion} · won {fmtDateTime(o.convertedAt)} by {o.salesOwnerName} · lead stays <b>WON</b> regardless of project/finance status
          </>
        }
        actions={p.cancel && open && <Button variant="danger" onClick={() => setCancel(true)}>Cancel order</Button>}
      />

      {open && data.blockers.length > 0 && (
        <div className="mb-5 rounded-2xl bg-amber-100 p-4 text-sm text-amber-900">
          <p className="flex items-center gap-2 font-medium">
            <AlertTriangle className="size-4" /> Order cannot close yet
          </p>
          <ul className="mt-1 list-disc pl-6">
            {data.blockers.map((b: string) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}
      {o.status === 'CLOSED' && (
        <div className="mb-5 flex items-center gap-2 rounded-2xl bg-success-soft p-4 text-sm text-green-900">
          <CheckCircle2 className="size-4" /> Closed {fmtDateTime(o.closedAt)} — fully paid, handed over and documented.
        </div>
      )}
      {o.status === 'CANCELLED' && <div className="mb-5 rounded-2xl bg-danger-soft p-4 text-sm text-red-900">Cancelled: {o.cancelReason}. Any refunds are reviewed separately by finance.</div>}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card title="Installation" subtitle="Move one step at a time; checklist gates Installed and Handover">
            <ol className="mb-5 flex flex-wrap gap-2">
              {PROJECT_STATUSES.map((s, i) => (
                <li key={s} className={cx('flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium', i < idx ? 'bg-periwinkle-soft text-ink' : i === idx ? 'bg-ink text-white' : 'bg-slate-100 text-slate-500')}>
                  {i < idx && <CheckCircle2 className="size-3.5" />}
                  {PROJECT_STATUS_LABELS[s]}
                </li>
              ))}
            </ol>
            <fieldset disabled={!p.update || !open} className="grid gap-3 sm:grid-cols-2">
              <Field label="Installer">
                <select className="input" disabled={!p.assignInstaller} value={form.installerId} onChange={(e) => setForm({ ...form, installerId: e.target.value })}>
                  <option value="">Not assigned</option>
                  {dir?.users.filter((u) => u.fieldRole).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Scheduled date">
                <input className="input" type="date" disabled={!p.assignInstaller} value={form.scheduledDate} onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })} />
              </Field>
              <div className="sm:col-span-2">
                <p className="label">Checklist</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {([
                    ['equipment', 'Equipment delivered & verified'],
                    ['photos', 'Installation photos captured'],
                    ['testing', 'System tested & commissioned'],
                    ['acknowledgement', 'Customer acknowledgement signed'],
                  ] as const).map(([k, label]) => (
                    <label key={k} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
                      <input type="checkbox" checked={form.checklist[k]} onChange={(e) => setForm({ ...form, checklist: { ...form.checklist, [k]: e.target.checked } })} />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
              <Field label="Net-metering ref (optional)">
                <input className="input" value={form.netMeteringRef} onChange={(e) => setForm({ ...form, netMeteringRef: e.target.value })} />
              </Field>
              <Field label="Subsidy application ref (optional, manual)">
                <input className="input" value={form.subsidyRef} onChange={(e) => setForm({ ...form, subsidyRef: e.target.value })} />
              </Field>
              <Field label="Notes" className="sm:col-span-2">
                <textarea className="input" value={form.installationNotes} onChange={(e) => setForm({ ...form, installationNotes: e.target.value })} />
              </Field>
            </fieldset>
            {p.update && open && (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button loading={busy === 'save'} onClick={() => save()}>
                  Save
                </Button>
                {next && (
                  <Button variant="primary" loading={busy === 'save'} onClick={() => save({ projectStatus: next }, `Moved to ${PROJECT_STATUS_LABELS[next]}`)}>
                    Save & move to “{PROJECT_STATUS_LABELS[next]}”
                  </Button>
                )}
                <Link to={`/leads/${lead.id}?tab=documents`}>
                  <Button variant="ghost">Upload completion certificate →</Button>
                </Link>
              </div>
            )}
          </Card>

          <Card title="Accepted quotation snapshot" subtitle="Immutable copy taken at conversion" padded={false}>
            <table className="w-full">
              <tbody className="divide-y divide-slate-100">
                {o.quoteSnapshot.items.map((i: any) => (
                  <tr key={i.id}>
                    <td className="td">{i.description}</td>
                    <td className="td text-right tabular-nums">× {i.quantity}</td>
                    <td className="td text-right tabular-nums">{formatINR(i.lineTotalPaise)}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50">
                  <td className="td font-medium" colSpan={2}>
                    Total incl. tax ({o.quoteSnapshot.taxBps / 100}%)
                  </td>
                  <td className="td text-right font-semibold tabular-nums">{formatINR(o.totalPaise)}</td>
                </tr>
              </tbody>
            </table>
          </Card>
        </div>

        <div className="space-y-5">
          <Card title="Invoice & collections">
            {invoice ? (
              <>
                <dl className="grid grid-cols-2 gap-3">
                  <KV label="Invoice">
                    <Link className="link" to={`/invoices/${invoice.id}`}>
                      {invoice.invoiceNo ?? 'Draft'}
                    </Link>
                  </KV>
                  <KV label="Status">
                    <StatusBadge status={invoice.status} />
                  </KV>
                  <KV label="Total">{formatINR(invoice.totalPaise)}</KV>
                  <KV label="Paid (confirmed)">{formatINR(invoice.paidPaise)}</KV>
                  <KV label="Balance">
                    <span className={invoice.balancePaise > 0 ? 'font-semibold text-amber-700' : 'font-semibold text-success'}>{formatINR(invoice.balancePaise)}</span>
                  </KV>
                  <KV label="Settlement">{invoice.status === 'ISSUED' ? <StatusBadge status={invoice.settlement} /> : '—'}</KV>
                </dl>
                <div className="mt-4 flex flex-wrap gap-2">
                  {invoice.status === 'DRAFT' && p.issueInvoice && (
                    <Button variant="primary" loading={busy === 'issue'} onClick={() => run('issue', () => post(`/orders/${o.id}/invoice`), (r: any) => `Invoice ${r.invoiceNo} issued`).then(reload)}>
                      Issue invoice
                    </Button>
                  )}
                  {invoice.status === 'ISSUED' && p.recordPayment && invoice.balancePaise > 0 && (
                    <Button variant="primary" onClick={() => setPay(invoice)}>
                      Record payment
                    </Button>
                  )}
                  <a href={`/api/v1/invoices/${invoice.id}/pdf`} target="_blank" rel="noreferrer">
                    <Button icon={<FileDown className="size-4" />}>PDF</Button>
                  </a>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500">Invoice details are visible to finance and managers.</p>
            )}
          </Card>
          {data.payments.length > 0 && (
            <Card title="Payment ledger" padded={false}>
              <PaymentRows payments={data.payments} onChanged={reload} compact />
            </Card>
          )}
          {data.warranty && (
            <Card title={<span className="flex items-center gap-2"><ShieldCheck className="size-4 text-ink" /> Warranty</span>}>
              <p className="text-sm font-medium">
                {fmtDate(data.warranty.startDate)} – {fmtDate(data.warranty.endDate)}
              </p>
              <ul className="mt-2 list-disc pl-5 text-xs text-slate-600">
                {data.warranty.equipment.map((e: string) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Customer">
            <dl className="space-y-2">
              <KV label="Name">{o.customerName} ({o.customerNo})</KV>
              <KV label="Phone">{lead.phone}</KV>
              <KV label="Site">{lead.address || lead.city}</KV>
              <KV label="Source">{lead.source}</KV>
            </dl>
          </Card>
        </div>
      </div>
      {pay && (
        <RecordPaymentModal
          invoice={pay}
          onClose={() => setPay(null)}
          onDone={() => {
            setPay(null);
            void reload();
          }}
        />
      )}
      <ReasonModal
        open={cancel}
        title="Cancel order"
        confirmLabel="Cancel order"
        danger
        onClose={() => setCancel(false)}
        onConfirm={async (reason) => {
          try {
            await post(`/orders/${o.id}/cancel`, { reason });
            toast.success('Order cancelled — finance notified to review any refund');
            setCancel(false);
            void reload();
          } catch (e) {
            toast.error(e);
          }
        }}
      />
    </div>
  );
}
