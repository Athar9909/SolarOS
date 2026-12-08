import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, FileDown, Plus } from 'lucide-react';
import { PAYMENT_METHODS } from '@solar/shared';
import { ApiError, del, newIdempotencyKey, post, useApi } from '../lib/api';
import { useAuth, useToast } from '../lib/app';
import { fmtDate, fmtDateTime, formatINR, istToday, rupeesToPaise } from '../lib/format';
import { Badge, Button, Card, ConfirmModal, DangerButton, Empty, ErrorBox, Field, KV, Loading, Modal, PageHeader, ReasonModal, RowActions, StatusBadge, Tabs, useAction, ViewButton } from '../components/ui';

export function InvoicesPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('outstanding') === '1' ? 'outstanding' : params.get('status') ?? '';
  const url = tab === 'outstanding' ? '/invoices?outstanding=1' : `/invoices${tab ? `?status=${tab}` : ''}`;
  const { data, error, loading, reload } = useApi<any>(url);
  const total = (k: string) => (data?.items ?? []).filter((i: any) => i.status === 'ISSUED').reduce((a: number, i: any) => a + i[k], 0);
  const { can } = useAuth();
  const { run } = useAction();
  const [act, setAct] = useState<null | { kind: 'delete' | 'void'; inv: any }>(null);
  return (
    <div>
      <PageHeader title="Invoices" subtitle="SAMPLE / NOT A TAX INVOICE. Issued invoices are immutable — corrections are made by voiding with a reason and issuing a replacement." />
      {data && (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="glass col-span-2 rounded-[20px] p-4 sm:col-span-1 sm:rounded-[var(--radius-card)] sm:p-5">
            <p className="text-xs text-slate-500">Invoiced (listed)</p>
            <p className="text-lg font-semibold sm:text-xl tabular-nums">{formatINR(total('totalPaise'), { whole: true })}</p>
          </div>
          <div className="glass rounded-[20px] p-4 sm:rounded-[var(--radius-card)] sm:p-5">
            <p className="text-xs text-slate-500">Collected (confirmed)</p>
            <p className="text-lg font-semibold sm:text-xl text-success tabular-nums">{formatINR(total('paidPaise'), { whole: true })}</p>
          </div>
          <div className="glass rounded-[20px] p-4 sm:rounded-[var(--radius-card)] sm:p-5">
            <p className="text-xs text-slate-500">Outstanding</p>
            <p className="text-lg font-semibold sm:text-xl text-amber-700 tabular-nums">{formatINR(total('balancePaise'), { whole: true })}</p>
          </div>
        </div>
      )}
      <Card padded={false}>
        <div className="px-3 pt-2">
          <Tabs
            value={tab}
            onChange={(t) => setParams(t === 'outstanding' ? { outstanding: '1' } : t ? { status: t } : {})}
            tabs={[
              { key: '', label: 'All' },
              { key: 'outstanding', label: 'Outstanding' },
              { key: 'DRAFT', label: 'Drafts' },
              { key: 'ISSUED', label: 'Issued' },
              { key: 'VOID', label: 'Void' },
            ]}
          />
        </div>
        <ErrorBox error={error} onRetry={reload} />
        {loading && !data && <Loading />}
        {data &&
          (data.items.length ? (
            <table className="w-full">
              <thead className="bg-slate-50">
                <tr>
                  {['Invoice', 'Customer', 'Issued', 'Due', 'Total', 'Paid', 'Balance', 'Status'].map((h) => (
                    <th key={h} className="th">
                      {h}
                    </th>
                  ))}
                  <th className="th text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((i: any) => (
                  <tr key={i.id} className="hover:bg-slate-50/70">
                    <td className="td">
                      <Link to={`/invoices/${i.id}`} className="font-medium whitespace-nowrap row-link">
                        {i.invoiceNo ?? 'Draft'}
                      </Link>
                      <p className="text-xs text-slate-500">{i.orderNo}</p>
                    </td>
                    <td className="td">{i.customerName}</td>
                    <td className="td">{fmtDate(i.issuedAt)}</td>
                    <td className={`td ${i.overdue ? 'font-medium text-red-700' : ''}`}>{fmtDate(i.dueDate)}</td>
                    <td className="td tabular-nums">{formatINR(i.totalPaise, { whole: true })}</td>
                    <td className="td tabular-nums">{formatINR(i.paidPaise, { whole: true })}</td>
                    <td className="td font-medium tabular-nums">{i.status === 'ISSUED' ? formatINR(i.balancePaise, { whole: true }) : '—'}</td>
                    <td className="td">
                      <div className="flex gap-1">
                        <StatusBadge status={i.status} />
                        {i.status === 'ISSUED' && <StatusBadge status={i.settlement} />}
                        {i.overdue && <Badge tone="red">Overdue</Badge>}
                      </div>
                    </td>
                    <td className="td">
                      <RowActions>
                        <ViewButton to={`/invoices/${i.id}`} />
                        {i.status === 'DRAFT' && can('invoices', 'issue') && <DangerButton kind="delete" onClick={() => setAct({ kind: 'delete', inv: i })} />}
                        {i.status === 'ISSUED' && can('invoices', 'void') && (
                          <DangerButton kind="void" disabled={i.paidPaise > 0} title={i.paidPaise > 0 ? 'Reverse the confirmed payments on this invoice before voiding it' : 'Void with a reason; a replacement draft is created'} onClick={() => setAct({ kind: 'void', inv: i })} />
                        )}
                      </RowActions>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty title="No invoices here" />
          ))}
      </Card>
      <ConfirmModal
        open={act?.kind === 'delete'}
        title="Delete draft invoice?"
        onClose={() => setAct(null)}
        onConfirm={async () => {
          await run('del', () => del(`/invoices/${act!.inv.id}`), 'Draft invoice deleted');
          setAct(null);
          reload();
        }}
      >
        <p>
          The draft for <b className="text-ink">{act?.inv.orderNo}</b> ({act && formatINR(act.inv.totalPaise, { whole: true })}) will be removed. It was never issued, so no invoice number is lost. A new draft is created
          the next time the order is invoiced.
        </p>
      </ConfirmModal>
      <ReasonModal
        open={act?.kind === 'void'}
        title={`Void ${act?.inv.invoiceNo ?? ''}`}
        confirmLabel="Void invoice"
        danger
        onClose={() => setAct(null)}
        onConfirm={async (reason) => {
          await run('void', () => post(`/invoices/${act!.inv.id}/void`, { reason }), 'Invoice voided — a replacement draft was created');
          setAct(null);
          reload();
        }}
      >
        <p className="mb-3 text-sm text-ink-muted">Issued invoices are never deleted. Voiding keeps it on record, marked void, and creates a replacement draft.</p>
      </ReasonModal>
    </div>
  );
}

export function InvoiceDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, error, loading, reload } = useApi<any>(`/invoices/${id}`);
  const { busy, run } = useAction();
  const [pay, setPay] = useState(false);
  const [voiding, setVoiding] = useState(false);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !data) return <Loading />;
  if (!data) return null;
  const { invoice: i, permissions: p, customer, order } = data;
  return (
    <div>
      <button onClick={() => nav(-1)} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="size-4" /> Back
      </button>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {i.invoiceNo ?? 'Draft invoice'} <StatusBadge status={i.status} /> {i.status === 'ISSUED' && <StatusBadge status={i.settlement} />}
          </span>
        }
        subtitle={
          <>
            {customer.name} · order{' '}
            <Link className="link" to={`/orders/${order.id}`}>
              {order.orderNo}
            </Link>{' '}
            · <Badge tone="amber">SAMPLE / NOT A TAX INVOICE</Badge>
          </>
        }
        actions={
          <>
            <a href={`/api/v1/invoices/${i.id}/pdf`} target="_blank" rel="noreferrer">
              <Button icon={<FileDown className="size-4" />}>Download PDF</Button>
            </a>
            {i.status === 'DRAFT' && p.issue && (
              <Button variant="primary" loading={busy === 'issue'} onClick={() => run('issue', () => post(`/orders/${order.id}/invoice`), 'Invoice issued').then(reload)}>
                Issue invoice
              </Button>
            )}
            {i.status === 'ISSUED' && p.void && (
              <Button variant="danger" onClick={() => setVoiding(true)}>
                Void
              </Button>
            )}
            {i.status === 'ISSUED' && p.record && i.balancePaise > 0 && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setPay(true)}>
                Record payment
              </Button>
            )}
          </>
        }
      />
      {i.status === 'VOID' && (
        <div className="mb-5 rounded-2xl bg-danger-soft p-4 text-sm text-red-900">
          Voided {fmtDateTime(i.voidedAt)}: {i.voidReason}.{' '}
          {data.replacement && (
            <Link className="font-medium underline" to={`/invoices/${data.replacement}`}>
              Open replacement →
            </Link>
          )}
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Items" className="lg:col-span-2" padded={false}>
          <table className="w-full">
            <thead className="bg-slate-50">
              <tr>
                <th className="th">Description</th>
                <th className="th text-right">Qty</th>
                <th className="th text-right">Rate</th>
                <th className="th text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {i.items.map((it: any, n: number) => (
                <tr key={n}>
                  <td className="td">{it.description}</td>
                  <td className="td text-right tabular-nums">{it.quantity}</td>
                  <td className="td text-right tabular-nums">{formatINR(it.unitPricePaise)}</td>
                  <td className="td text-right tabular-nums">{formatINR(it.lineTotalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="ml-auto max-w-xs space-y-1 p-5 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-500">Subtotal</dt>
              <dd>{formatINR(i.subtotalPaise)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Discount</dt>
              <dd>− {formatINR(i.discountPaise)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Tax ({i.taxBps / 100}%)</dt>
              <dd>{formatINR(i.taxPaise)}</dd>
            </div>
            <div className="flex justify-between border-t pt-1 font-semibold">
              <dt>Total</dt>
              <dd>{formatINR(i.totalPaise)}</dd>
            </div>
          </dl>
        </Card>
        <Card title="Balance">
          <dl className="grid grid-cols-2 gap-3">
            <KV label="Issued">{fmtDate(i.issuedAt)}</KV>
            <KV label="Due">{fmtDate(i.dueDate)}</KV>
            <KV label="Confirmed payments">{formatINR(i.paidPaise)}</KV>
            <KV label="Pending confirmation">{formatINR(i.pendingPaise)}</KV>
          </dl>
          <div className="mt-4 rounded-lg bg-slate-50 p-4 text-center">
            <p className="text-xs text-slate-500">Balance due</p>
            <p className={`text-2xl font-semibold tabular-nums ${i.balancePaise > 0 ? 'text-amber-700' : 'text-success'}`}>{formatINR(i.balancePaise)}</p>
            <p className="mt-1 text-[11px] text-slate-400">Only confirmed, non-reversed payments reduce the balance</p>
          </div>
        </Card>
      </div>
      <Card title="Payment ledger" className="mt-5" padded={false}>
        {data.payments.length ? <PaymentRows payments={data.payments} onChanged={reload} /> : <Empty title="No payments recorded" />}
      </Card>
      {pay && (
        <RecordPaymentModal
          invoice={i}
          onClose={() => setPay(false)}
          onDone={() => {
            setPay(false);
            void reload();
          }}
        />
      )}
      <ReasonModal
        open={voiding}
        title="Void invoice"
        confirmLabel="Void & create replacement draft"
        danger
        onClose={() => setVoiding(false)}
        onConfirm={async (reason) => {
          const r = await run('void', () => post(`/invoices/${i.id}/void`, { reason }), 'Invoice voided; replacement draft created');
          setVoiding(false);
          if (r) nav(`/invoices/${(r as any).replacement.id}`);
        }}
      />
    </div>
  );
}

export function RecordPaymentModal({ invoice, onClose, onDone }: { invoice: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const available = invoice.balancePaise - (invoice.pendingPaise ?? 0);
  const [f, setF] = useState({ amount: String(Math.min(Math.round((invoice.totalPaise * 0.3) / 100), available / 100)), method: 'UPI', reference: '', paidOn: istToday(), notes: '' });
  const [key] = useState(newIdempotencyKey); // one key per form → double-click / retry safe
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal
      open
      onClose={onClose}
      title={`Record payment · ${invoice.invoiceNo}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                const r = await post(`/invoices/${invoice.id}/payments`, { amountPaise: rupeesToPaise(f.amount), method: f.method, reference: f.reference, paidOn: f.paidOn, notes: f.notes, idempotencyKey: key });
                toast.success(r.duplicate ? 'Already recorded (duplicate submission ignored)' : `Payment ${r.payment.paymentNo} recorded — pending confirmation`);
                onDone();
              } catch (e) {
                setErr(e instanceof ApiError ? e.message : String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Record (pending)
          </Button>
        </>
      }
    >
      <p className="mb-3 rounded-lg bg-slate-50 p-2 text-xs text-slate-500">
        Balance {formatINR(invoice.balancePaise)}
        {invoice.pendingPaise ? `, of which ${formatINR(invoice.pendingPaise)} is pending confirmation` : ''}. Recorded payments reduce the balance only after confirmation. No payment gateway is involved.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount (₹)">
          <input className="input" type="number" min={1} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        </Field>
        <Field label="Method">
          <select className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </Field>
        <Field label="Transaction reference" hint="Duplicate references on the same invoice are blocked">
          <input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder="UTR / UPI ref / cheque no." />
        </Field>
        <Field label="Payment date">
          <input className="input" type="date" value={f.paidOn} onChange={(e) => setF({ ...f, paidOn: e.target.value })} />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
      {err && (
        <p className="mt-3 rounded-lg bg-red-50 p-2 text-sm text-red-800" role="alert">
          {err}
        </p>
      )}
    </Modal>
  );
}

export function PaymentRows({ payments, onChanged, compact }: { payments: any[]; onChanged: () => void; compact?: boolean }) {
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [reason, setReason] = useState<null | { p: any; kind: 'reject' | 'reverse' }>(null);
  return (
    <>
      <ul className="divide-y divide-slate-100">
        {payments.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
            <div>
              <p className="text-sm font-medium text-slate-800 tabular-nums">
                {formatINR(p.amountPaise)} <span className="font-normal text-slate-500">· {p.method}</span>
              </p>
              <p className="text-xs text-slate-500">
                {p.paymentNo} · paid {fmtDate(p.paidOn)}
                {p.reference && ` · ${p.reference}`}
                {!compact && ` · recorded by ${p.recordedByName}`}
                {p.confirmedByName && ` · confirmed by ${p.confirmedByName}`}
              </p>
              {p.rejectedReason && <p className="text-xs text-red-700">Rejected: {p.rejectedReason}</p>}
              {p.reverseReason && <p className="text-xs text-red-700">Reversed: {p.reverseReason}</p>}
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge status={p.status} />
              {p.status === 'PENDING' && can('payments', 'confirm') && (
                <>
                  <Button size="sm" variant="subtle" loading={busy === p.id} onClick={() => run(p.id, () => post(`/payments/${p.id}/confirm`), 'Payment confirmed — balance updated').then(onChanged)}>
                    Confirm
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setReason({ p, kind: 'reject' })}>
                    Reject
                  </Button>
                </>
              )}
              {p.status === 'CONFIRMED' && can('payments', 'reverse') && !compact && (
                <Button size="sm" variant="ghost" onClick={() => setReason({ p, kind: 'reverse' })}>
                  Reverse
                </Button>
              )}
              {p.status === 'CONFIRMED' && (
                <a className="text-xs link" href={`/api/v1/payments/${p.id}/receipt`} target="_blank" rel="noreferrer">
                  Receipt
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
      <ReasonModal
        open={!!reason}
        title={reason?.kind === 'reverse' ? 'Reverse confirmed payment' : 'Reject payment'}
        confirmLabel={reason?.kind === 'reverse' ? 'Reverse' : 'Reject'}
        danger
        onClose={() => setReason(null)}
        onConfirm={async (r) => {
          await run('reason', () => post(`/payments/${reason!.p.id}/${reason!.kind}`, { reason: r }), reason!.kind === 'reverse' ? 'Payment reversed (audited, not deleted)' : 'Payment rejected');
          setReason(null);
          onChanged();
        }}
      />
    </>
  );
}

export function PaymentsPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'PENDING';
  const { data, error, loading, reload } = useApi<any>(`/payments${status !== 'ALL' ? `?status=${status}` : ''}`);
  return (
    <div>
      <PageHeader title="Payments" subtitle="Accountant records → finance confirms. Confirmation, rejection and reversal are audited; nothing is hard-deleted." />
      <Card padded={false}>
        <div className="px-3 pt-2">
          <Tabs
            value={status}
            onChange={(s) => setParams({ status: s })}
            tabs={[
              { key: 'PENDING', label: 'Pending confirmation' },
              { key: 'CONFIRMED', label: 'Confirmed' },
              { key: 'REJECTED', label: 'Rejected' },
              { key: 'REVERSED', label: 'Reversed' },
              { key: 'ALL', label: 'All' },
            ]}
          />
        </div>
        <ErrorBox error={error} onRetry={reload} />
        {loading && !data && <Loading />}
        {data &&
          (data.items.length ? (
            <>
              <div className="grid grid-cols-[1fr_auto] border-b border-slate-100 bg-slate-50 px-5 py-2 text-xs text-slate-500">
                <span>{data.items.length} payment(s)</span>
                <span className="font-medium tabular-nums">Total {formatINR(data.items.reduce((a: number, p: any) => a + p.amountPaise, 0))}</span>
              </div>
              <ul className="divide-y divide-slate-100">
                {data.items.map((p: any) => (
                  <li key={p.id} className="px-0">
                    <div className="flex items-center gap-2 px-5 pt-3 text-xs text-slate-500">
                      <Link to={`/invoices/${p.invoiceId}`} className="font-medium text-slate-700 row-link">
                        {p.customerName}
                      </Link>
                      · {p.invoiceNo} · {p.orderNo}
                      <span className="ml-auto">
                        <ViewButton to={`/invoices/${p.invoiceId}`} label="View invoice" />
                      </span>
                    </div>
                    <PaymentRows payments={[p]} onChanged={reload} />
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <Empty title="No payments in this state" />
          ))}
      </Card>
    </div>
  );
}
