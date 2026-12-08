import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertOctagon, CheckCircle2, Copy, FlaskConical, Repeat, Send, UserPlus } from 'lucide-react';
import { SOURCE_LABELS, type LeadSource } from '@solar/shared';
import { patch, post, useApi } from '../lib/api';
import { useAuth, useToast } from '../lib/app';
import { fmtDateTime, timeAgo } from '../lib/format';
import { Badge, Button, Card, cx, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Pagination, StatusBadge, Tabs } from '../components/ui';

type Tab = 'sources' | 'log' | 'review';

export function IntegrationsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) ?? 'sources';
  const { data, error, loading, reload } = useApi<any>('/integrations');
  const [last, setLast] = useState<any[]>([]);
  return (
    <div>
      <PageHeader
        title="Integrations"
        subtitle="All sources run through local simulated adapters with the same normalized contract a production Meta / Google / Justdial adapter would use. No live credentials are configured."
      />
      <Tabs<Tab>
        value={tab}
        onChange={(t) => setParams({ tab: t })}
        tabs={[
          { key: 'sources', label: 'Sources' },
          { key: 'log', label: 'Event log' },
          { key: 'review', label: 'Review queue', count: data?.openReview },
        ]}
      />
      <div className="mt-5">
        <ErrorBox error={error} onRetry={reload} />
        {loading && !data && <Loading />}
        {data && tab === 'sources' && (
          <div className="space-y-5">
            {last.length > 0 && (
              <Card title="Latest simulated deliveries" padded={false} actions={<Button size="sm" variant="ghost" onClick={() => setLast([])}>Clear</Button>}>
                <ul className="divide-y divide-slate-100">
                  {last.map((r, i) => (
                    <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
                      <span className="flex items-center gap-2">
                        <Badge>{SOURCE_LABELS[r.source as LeadSource]}</Badge>
                        <StatusBadge status={r.ingestionStatus} />
                        <span className="text-slate-700">{r.message}</span>
                      </span>
                      <span className="flex items-center gap-3 text-xs text-slate-500">
                        {r.assignedEmployeeName && (
                          <span className="inline-flex items-center gap-1 font-medium text-ink">
                            <UserPlus className="size-3.5" /> {r.assignedEmployeeName}
                          </span>
                        )}
                        {r.leadId && (
                          <Link className="link" to={`/leads/${r.leadId}`}>
                            {r.leadNo ?? 'Open lead'} →
                          </Link>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            <div className="grid gap-5 md:grid-cols-2">
              {data.items.map((s: any) => (
                <SourceCard key={s.source} s={s} canSimulate={can('integrations', 'simulate')} onResult={(r) => (setLast((x) => [{ ...r, source: s.source }, ...x].slice(0, 8)), reload())} onChanged={reload} />
              ))}
            </div>
            <Card title="Normalized lead event contract" subtitle="Every adapter maps its payload to this shape before dedup and assignment">
              <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 text-xs leading-relaxed text-periwinkle-soft">{`{
  "source": "META | GOOGLE | JUSTDIAL | MANUAL",
  "externalEventId": "meta-demo-001",      // unique per source → idempotent replays
  "externalLeadId": "…", "campaign": "Rooftop demo", "adGroup": null,
  "receivedAt": "2026-12-07T05:30:00Z",
  "fullName": "Demo Customer A", "phone": "+919000000001",   // normalized to E.164
  "email": null, "city": "Lucknow", "postalCode": "226010",
  "systemInterestKw": 3, "message": "", "consentStatus": "GRANTED"
}
→ { leadId, ingestionStatus, assignedEmployeeId, assignmentStatus }`}</pre>
              <p className="mt-3 text-xs text-slate-500">
                Live webhook endpoint <code>POST /api/v1/webhooks/:source</code> is {data.webhooksEnabled ? 'enabled (shared-secret protected)' : 'disabled for live traffic in this POC'}. Production adapters add provider signature verification and secret storage.
              </p>
            </Card>
          </div>
        )}
        {tab === 'log' && <EventLog />}
        {tab === 'review' && <ReviewQueue onChanged={reload} />}
      </div>
    </div>
  );
}

function SourceCard({ s, canSimulate, onResult, onChanged }: { s: any; canSimulate: boolean; onResult: (r: any) => void; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const fire = async (kind: string) => {
    setBusy(kind);
    try {
      const r = await post(`/integrations/${s.source}/test-event`, { kind });
      onResult(r);
      const tone = r.ingestionStatus === 'PROCESSED' ? 'success' : 'info';
      toast[tone](`${s.label}: ${r.message}${r.assignedEmployeeName && r.ingestionStatus === 'PROCESSED' ? ` → ${r.assignedEmployeeName}` : ''}`);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  const toggle = async (field: 'enabled' | 'simulateOutage') => {
    try {
      await patch(`/integrations/${s.source}`, { [field]: !s[field] });
      onChanged();
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          {s.label} <Badge tone="slate">Simulated</Badge> {s.enabled ? <Badge tone="green">Enabled</Badge> : <Badge tone="red">Disabled</Badge>}
          {s.simulateOutage && <Badge tone="red">Outage simulated</Badge>}
        </span>
      }
      subtitle={s.description}
    >
      <dl className="grid grid-cols-3 gap-2 sm:grid-cols-5 text-center">
        {[
          ['Received', s.counts.total],
          ['Created', s.counts.processed],
          ['Duplicates', s.counts.duplicate],
          ['Review', s.counts.review],
          ['Failed', s.counts.failed],
        ].map(([l, v]) => (
          <div key={l as string} className="rounded-lg bg-slate-50 py-2">
            <dt className="text-[11px] text-slate-500">{l}</dt>
            <dd className="text-lg font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-slate-500">
        Last event: {s.lastEventAt ? `${timeAgo(s.lastEventAt)} (${s.lastEventStatus?.toLowerCase()})` : 'never'} · success {s.success} / failure {s.failure}
      </p>
      {canSimulate && (
        <>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" variant="primary" icon={<Send className="size-3.5" />} disabled={!s.enabled} loading={busy === 'new'} onClick={() => fire('new')}>
              Send test lead
            </Button>
            <Button size="sm" icon={<Repeat className="size-3.5" />} disabled={!s.enabled || !s.counts.total} loading={busy === 'replay'} onClick={() => fire('replay')} title="Re-deliver the last event with the same externalEventId">
              Replay last event
            </Button>
            <Button size="sm" icon={<Copy className="size-3.5" />} disabled={!s.enabled} loading={busy === 'duplicate'} onClick={() => fire('duplicate')} title="Same phone as an existing lead from another source">
              Same phone, new source
            </Button>
            <Button size="sm" icon={<AlertOctagon className="size-3.5" />} disabled={!s.enabled} loading={busy === 'invalid'} onClick={() => fire('invalid')}>
              Invalid contact
            </Button>
          </div>
          <div className="mt-3 flex gap-4 text-xs text-slate-600">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={s.enabled} onChange={() => toggle('enabled')} /> Source enabled
            </label>
            <label className="flex items-center gap-1.5" title="Events are stored as FAILED and retried with bounded backoff once the outage is cleared">
              <FlaskConical className="size-3.5" />
              <input type="checkbox" checked={s.simulateOutage} onChange={() => toggle('simulateOutage')} /> Simulate provider outage
            </label>
          </div>
        </>
      )}
    </Card>
  );
}

function EventLog() {
  const [source, setSource] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useApi<any>(`/integration-events?page=${page}${source ? `&source=${source}` : ''}${status ? `&status=${status}` : ''}`);
  const [open, setOpen] = useState<any>(null);
  return (
    <Card padded={false}>
      <div className="flex flex-wrap gap-2 border-b border-slate-100 p-3">
        <select className="input w-auto" value={source} onChange={(e) => (setSource(e.target.value), setPage(1))} aria-label="Source">
          <option value="">All sources</option>
          {['META', 'GOOGLE', 'JUSTDIAL', 'MANUAL', 'CSV'].map((s) => (
            <option key={s} value={s}>
              {SOURCE_LABELS[s as LeadSource]}
            </option>
          ))}
        </select>
        <select className="input w-auto" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Status">
          <option value="">All statuses</option>
          {['PROCESSED', 'DUPLICATE', 'NEEDS_REVIEW', 'FAILED', 'RECEIVED'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <Button size="sm" variant="ghost" onClick={reload}>
          Refresh
        </Button>
      </div>
      <ErrorBox error={error} />
      {loading && !data && <Loading />}
      {data && (
        <>
          <table className="w-full">
            <thead className="bg-slate-50">
              <tr>
                {['Received', 'Source', 'External event id', 'Status', 'Lead', 'Assigned to', 'Deliveries', ''].map((h) => (
                  <th key={h} className="th">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((e: any) => (
                <tr key={e.id}>
                  <td className="td text-slate-500">{fmtDateTime(e.createdAt)}</td>
                  <td className="td">{SOURCE_LABELS[e.source as LeadSource]}</td>
                  <td className="td font-mono text-xs">{e.externalEventId}</td>
                  <td className="td">
                    <StatusBadge status={e.status} />
                    {e.errorMessage && <p className="mt-0.5 max-w-xs truncate text-xs text-red-700" title={e.errorMessage}>{e.errorMessage}</p>}
                  </td>
                  <td className="td">{e.leadId ? <Link className="link" to={`/leads/${e.leadId}`}>{e.leadNo}</Link> : '—'}</td>
                  <td className="td">{e.assignedEmployeeName ?? (e.assignmentStatus === 'UNASSIGNED' ? <Badge tone="amber">Unassigned</Badge> : '—')}</td>
                  <td className="td tabular-nums">{e.deliveryCount}</td>
                  <td className="td">
                    <Button size="sm" variant="ghost" onClick={() => setOpen(e)}>
                      Payload
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.items.length && <Empty title="No events" />}
          <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
        </>
      )}
      <Modal open={!!open} onClose={() => setOpen(null)} title="Event payload" size="lg">
        {open && (
          <div className="space-y-3 text-xs">
            <p className="text-slate-500">Correlation id: <code>{open.correlationId}</code> · attempts {open.attempts}</p>
            <p className="font-medium">Original input (preserved for review)</p>
            <pre className="overflow-x-auto rounded-lg bg-slate-100 p-3">{JSON.stringify(open.originalInput, null, 2)}</pre>
            <p className="font-medium">Normalized</p>
            <pre className="overflow-x-auto rounded-lg bg-slate-100 p-3">{JSON.stringify(open.normalized, null, 2)}</pre>
          </div>
        )}
      </Modal>
    </Card>
  );
}

function ReviewQueue({ onChanged }: { onChanged: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any>('/integration-events?review=open&pageSize=50');
  const [fix, setFix] = useState<any>(null);
  const [fields, setFields] = useState({ fullName: '', phone: '', email: '', city: '' });
  const act = async (id: string, body: any, msg: string) => {
    try {
      await post(`/integration-events/${id}/resolve`, body);
      toast.success(msg);
      setFix(null);
      void reload();
      onChanged();
    } catch (e) {
      toast.error(e);
    }
  };
  if (error) return <ErrorBox error={error} />;
  if (loading && !data) return <Loading />;
  return (
    <Card title="Review queue" subtitle="Invalid or ambiguous events never silently disappear — they wait here with the reason." padded={false}>
      {data?.items.length ? (
        <ul className="divide-y divide-slate-100">
          {data.items.map((e: any) => (
            <li key={e.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
              <div>
                <p className="text-sm font-medium text-slate-800">
                  {String(e.originalInput.fullName ?? e.normalized?.fullName ?? 'Unknown')} <span className="font-normal text-slate-500">· {SOURCE_LABELS[e.source as LeadSource]} · {fmtDateTime(e.createdAt)}</span>
                </p>
                <p className="text-sm text-red-700">{e.errorMessage}</p>
                <p className="mt-1 font-mono text-xs text-slate-500">{JSON.stringify(e.originalInput)}</p>
              </div>
              {can('integrations', 'review') && (
                <div className="flex flex-wrap gap-2">
                  {e.errorCode === 'MULTIPLE_MATCHES' ? (
                    e.candidates.map((c: any) => (
                      <Button key={c.id} size="sm" onClick={() => act(e.id, { action: 'attach', leadId: c.id }, `Attached to ${c.leadNo}`)}>
                        Attach to {c.leadNo}
                      </Button>
                    ))
                  ) : (
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<CheckCircle2 className="size-3.5" />}
                      onClick={() => {
                        setFix(e);
                        setFields({ fullName: String(e.originalInput.fullName ?? ''), phone: '', email: '', city: String(e.originalInput.city ?? '') });
                      }}
                    >
                      Correct & create
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => act(e.id, { action: 'dismiss', reason: 'Spam / unreachable' }, 'Dismissed')}>
                    Dismiss
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Empty title="Review queue is empty" icon={<CheckCircle2 className="size-5" />} />
      )}
      <Modal
        open={!!fix}
        onClose={() => setFix(null)}
        title="Correct contact details"
        size="sm"
        footer={
          <Button variant="primary" onClick={() => act(fix.id, { action: 'create', fields }, 'Lead created from corrected event')}>
            Create lead
          </Button>
        }
      >
        <div className={cx('space-y-3')}>
          <Field label="Full name">
            <input className="input" value={fields.fullName} onChange={(e) => setFields({ ...fields, fullName: e.target.value })} />
          </Field>
          <Field label="Mobile">
            <input className="input" value={fields.phone} onChange={(e) => setFields({ ...fields, phone: e.target.value })} placeholder="e.g. 9000012345" />
          </Field>
          <Field label="Email">
            <input className="input" value={fields.email} onChange={(e) => setFields({ ...fields, email: e.target.value })} />
          </Field>
          <Field label="City">
            <input className="input" value={fields.city} onChange={(e) => setFields({ ...fields, city: e.target.value })} />
          </Field>
        </div>
      </Modal>
    </Card>
  );
}
