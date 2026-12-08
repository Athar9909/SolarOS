import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, CheckCircle2, Circle, Clock, Download, FileText, Mail, Phone, PhoneCall, Plus, RefreshCw, Shuffle, Trash2, Upload } from 'lucide-react';
import {
  CALL_OUTCOME_LABELS, CALL_OUTCOMES, DOC_CATEGORIES, DOC_CATEGORY_LABELS, FEASIBILITY, LEAD_STAGES, LOST_REASONS, ROOF_TYPES, SHADING_LEVELS, SOURCE_LABELS, STAGE_LABELS,
  type DocCategory, type LeadSource, type LeadStage,
} from '@solar/shared';
import { api, ApiError, patch, post, useApi } from '../lib/api';
import { useAuth, useToast } from '../lib/app';
import { fmtDate, fmtDateTime, formatINR, fromLocalInput, paiseToRupees, rupeesToPaise, timeAgo, toLocalInput } from '../lib/format';
import { Badge, Button, Card, cx, Empty, ErrorBox, Field, KV, Loading, Modal, ReasonModal, StageBadge, StatusBadge, Tabs, useAction } from '../components/ui';
import { DeleteLeadModal, useDirectory } from './Leads';

type Tab = 'overview' | 'timeline' | 'followups' | 'survey' | 'documents' | 'quotations' | 'order';

export function LeadDetailPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) ?? 'overview';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const { data, error, loading, reload } = useApi<any>(`/leads/${id}`);
  const timeline = useApi<any>(`/leads/${id}/timeline`);
  const [modal, setModal] = useState<null | 'call' | 'stage' | 'assign' | 'followup' | 'opportunity' | 'delete'>(null);
  const goBack = useNavigate();
  const refresh = () => {
    void reload();
    void timeline.reload();
  };

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !data) return <Loading />;
  if (!data) return null;
  const { lead, permissions: p } = data;
  const closed = lead.stage === 'WON' || lead.stage === 'LOST';

  return (
    <div>
      <button onClick={() => goBack(-1)} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="size-4" /> Back
      </button>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4 glass rounded-[var(--radius-card)] p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold text-slate-900">{lead.fullName}</h1>
            <StageBadge stage={lead.stage} />
            {lead.slaBreached && (
              <Badge tone="red">
                <Clock className="size-3" /> First-contact SLA missed
              </Badge>
            )}
            {lead.needsRedistribution && <Badge tone="amber">Owner deactivated — redistribute</Badge>}
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {lead.leadNo} · {SOURCE_LABELS[lead.source as LeadSource]} · {lead.campaign} · created {fmtDateTime(lead.createdAt)}
          </p>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700">
            {lead.phone && (
              <span className="inline-flex items-center gap-1.5">
                <Phone className="size-3.5 text-slate-400" />
                {lead.phone}
              </span>
            )}
            {lead.email && (
              <span className="inline-flex items-center gap-1.5">
                <Mail className="size-3.5 text-slate-400" />
                {lead.email}
              </span>
            )}
            <span>
              Owner: <b className="font-medium">{lead.ownerName ?? 'Unassigned'}</b>
            </span>
            {lead.requirementKw && <span>{lead.requirementKw} kW</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {p.activity && !closed && (
            <Button variant="primary" icon={<PhoneCall className="size-4" />} onClick={() => setModal('call')}>
              Log call / note
            </Button>
          )}
          {p.activity && !closed && (
            <Button icon={<Plus className="size-4" />} onClick={() => setModal('followup')}>
              Follow-up
            </Button>
          )}
          {(p.update || p.correction) && lead.stage !== 'WON' && (
            <Button icon={<Shuffle className="size-4" />} onClick={() => setModal('stage')}>
              Change stage
            </Button>
          )}
          {p.assign && !closed && <Button onClick={() => setModal('assign')}>{lead.ownerId ? 'Reassign' : 'Assign'}</Button>}
          {p.assign && lead.stage === 'WON' && <Button onClick={() => setModal('opportunity')}>New linked opportunity</Button>}
          {p.delete && lead.history.length === 0 && (
            <Button variant="danger" icon={<Trash2 className="size-4" />} onClick={() => setModal('delete')}>
              Delete
            </Button>
          )}
        </div>
      </div>

      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'overview', label: 'Overview' },
          { key: 'timeline', label: 'Timeline', count: timeline.data?.items.length },
          { key: 'followups', label: 'Follow-ups', count: data.followUps.filter((f: any) => f.status === 'PENDING').length },
          { key: 'survey', label: 'Site survey' },
          { key: 'documents', label: 'Documents', count: data.documents.length },
          { key: 'quotations', label: 'Quotations', count: data.quotations.length },
          { key: 'order', label: 'Order', hidden: !data.order },
        ]}
      />
      <DeleteLeadModal lead={modal === 'delete' ? lead : null} onClose={() => setModal(null)} onDone={() => goBack('/leads', { replace: true })} />
      <div className="mt-5">
        {tab === 'overview' && <OverviewTab data={data} onSaved={refresh} goto={setTab} />}
        {tab === 'timeline' && <Timeline items={timeline.data?.items} />}
        {tab === 'followups' && <FollowUpsTab data={data} onChanged={refresh} onNew={() => setModal('followup')} />}
        {tab === 'survey' && <SurveyTab data={data} onChanged={refresh} />}
        {tab === 'documents' && <DocumentsTab data={data} onChanged={refresh} />}
        {tab === 'quotations' && <QuotesTab data={data} />}
        {tab === 'order' && data.order && <OrderTab order={data.order} />}
      </div>

      <LogCallModal open={modal === 'call'} lead={lead} followUps={data.followUps} onClose={() => setModal(null)} onDone={refresh} />
      <StageModal open={modal === 'stage'} data={data} onClose={() => setModal(null)} onDone={refresh} />
      <AssignModal open={modal === 'assign'} data={data} onClose={() => setModal(null)} onDone={refresh} />
      <FollowUpModal open={modal === 'followup'} leadId={lead.id} onClose={() => setModal(null)} onDone={refresh} />
      <OpportunityModal open={modal === 'opportunity'} leadId={lead.id} onClose={() => setModal(null)} />
    </div>
  );
}

// ---------------- Overview ----------------

function OverviewTab({ data, onSaved, goto }: { data: any; onSaved: () => void; goto: (t: Tab) => void }) {
  const { lead, permissions: p } = data;
  const toast = useToast();
  const [f, setF] = useState({ fullName: '', phone: '', email: '', city: '', postalCode: '', address: '', requirementKw: '', budget: '', message: '' });
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    setF({
      fullName: lead.fullName, phone: lead.phone ?? '', email: lead.email ?? '', city: lead.city, postalCode: lead.postalCode, address: lead.address,
      requirementKw: lead.requirementKw ? String(lead.requirementKw) : '', budget: paiseToRupees(lead.estimatedBudgetPaise), message: lead.message,
    });
  }, [lead]);
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    setErrors({});
    try {
      await patch(`/leads/${lead.id}`, {
        version: lead.version, fullName: f.fullName, phone: f.phone || null, email: f.email || null, city: f.city, postalCode: f.postalCode, address: f.address,
        requirementKw: f.requirementKw ? Number(f.requirementKw) : null, estimatedBudgetPaise: f.budget ? rupeesToPaise(f.budget) : null, message: f.message,
      });
      toast.success('Lead details saved');
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) setErrors(e.fieldErrors);
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const ro = !p.update || lead.stage === 'WON';
  const docsOk = data.requiredDocs.every((c: string) => data.documents.some((d: any) => d.category === c && d.status === 'APPROVED'));
  const survey = data.surveys.find((s: any) => s.status !== 'WAIVED') ?? data.surveys[0];
  const sentQuote = data.quotations.find((q: any) => q.status === 'SENT' || q.status === 'ACCEPTED');
  const steps = [
    { done: !!lead.ownerId, label: 'Assigned to a sales executive', tab: 'overview' as Tab },
    { done: !!lead.firstContactAt, label: 'First call logged', tab: 'timeline' as Tab },
    { done: lead.furthestRank >= 2, label: 'Qualified: address, kW & budget recorded', tab: 'overview' as Tab },
    { done: !!survey && (survey.status === 'COMPLETED' || survey.status === 'WAIVED'), label: 'Site survey completed or waived', tab: 'survey' as Tab },
    { done: docsOk, label: 'Required documents approved', tab: 'documents' as Tab },
    { done: !!sentQuote, label: 'Quotation approved & sent', tab: 'quotations' as Tab },
    { done: lead.stage === 'WON', label: 'Accepted → customer, order & invoice', tab: 'order' as Tab },
  ];

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Card
        title="Contact & requirement"
        subtitle={ro ? undefined : 'Edits are versioned — concurrent changes are detected'}
        className="lg:col-span-2"
        actions={
          !ro && (
            <Button size="sm" variant="primary" loading={busy} onClick={save}>
              Save changes
            </Button>
          )
        }
      >
        <fieldset disabled={ro} className="grid gap-3 sm:grid-cols-2">
          <Field label="Full name" error={errors.fullName}>
            <input className="input" value={f.fullName} onChange={up('fullName')} />
          </Field>
          <Field label="Mobile" error={errors.phone}>
            <input className="input" value={f.phone} onChange={up('phone')} />
          </Field>
          <Field label="Email" error={errors.email}>
            <input className="input" value={f.email} onChange={up('email')} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="City">
              <input className="input" value={f.city} onChange={up('city')} />
            </Field>
            <Field label="PIN code">
              <input className="input" value={f.postalCode} onChange={up('postalCode')} />
            </Field>
          </div>
          <Field label="Site address" className="sm:col-span-2" hint="Required to qualify">
            <input className="input" value={f.address} onChange={up('address')} placeholder="House no, street, locality" />
          </Field>
          <Field label="Requirement (kW)" hint="Required to qualify">
            <input className="input" type="number" min={0} step={0.5} value={f.requirementKw} onChange={up('requirementKw')} />
          </Field>
          <Field label="Estimated budget (₹)" hint="Required to qualify">
            <input className="input" type="number" min={0} value={f.budget} onChange={up('budget')} />
          </Field>
          <Field label="Customer message / notes" className="sm:col-span-2">
            <textarea className="input min-h-16" value={f.message} onChange={up('message')} />
          </Field>
        </fieldset>
      </Card>

      <div className="space-y-5">
        <Card title="Lead journey" subtitle="Sales, project and finance milestones are tracked separately">
          <ol className="space-y-2.5">
            {steps.map((s) => (
              <li key={s.label}>
                <button className="flex items-start gap-2 text-left text-sm" onClick={() => goto(s.tab)}>
                  {s.done ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <Circle className="mt-0.5 size-4 shrink-0 text-slate-300" />}
                  <span className={s.done ? 'text-slate-700' : 'text-slate-500'}>{s.label}</span>
                </button>
              </li>
            ))}
          </ol>
          {lead.stage === 'LOST' && (
            <p className="mt-3 rounded-lg bg-red-50 p-2 text-xs text-red-800">
              Lost: {lead.lostReason} — {lead.lostNote}
            </p>
          )}
        </Card>
        <Card title="Ownership & SLA">
          <dl className="grid grid-cols-2 gap-3">
            <KV label="Owner">{lead.ownerName}</KV>
            <KV label="Assigned">{lead.assignedAt && fmtDateTime(lead.assignedAt)}</KV>
            <KV label="First contact">{lead.firstContactAt ? fmtDateTime(lead.firstContactAt) : <span className={lead.slaBreached ? 'font-medium text-red-700' : 'text-slate-400'}>Not yet</span>}</KV>
            <KV label="Branch">{lead.branchName}</KV>
          </dl>
          {data.assignmentHistory.length > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <p className="mb-2 text-xs font-medium text-slate-500">Assignment history</p>
              <ul className="space-y-2">
                {data.assignmentHistory.map((h: any) => (
                  <li key={h.id} className="text-xs text-slate-600">
                    <span className="font-medium text-slate-800">{h.fromName ? `${h.fromName} → ${h.toName}` : h.toName}</span> · {h.mode === 'AUTO' ? 'auto' : `by ${h.actorName}`} · {fmtDateTime(h.assignedAt)}
                    <br />
                    <span className="text-slate-400">{h.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
        <Card title="Source history">
          <ul className="space-y-2">
            {data.touchpoints.map((t: any) => (
              <li key={t.id} className="flex items-start justify-between gap-2 text-sm">
                <div>
                  <p className="font-medium text-slate-800">{SOURCE_LABELS[t.source as LeadSource]}</p>
                  <p className="text-xs text-slate-500">{t.campaign}</p>
                </div>
                <div className="text-right">
                  {t.isOriginal ? <Badge tone="green">Original</Badge> : <Badge tone="violet">Repeat</Badge>}
                  <p className="mt-0.5 text-[11px] text-slate-400">{fmtDateTime(t.receivedAt)}</p>
                </div>
              </li>
            ))}
          </ul>
          {data.parentLead && (
            <p className="mt-3 text-xs text-slate-500">
              Linked to earlier opportunity{' '}
              <Link className="link" to={`/leads/${data.parentLead.id}`}>
                {data.parentLead.leadNo}
              </Link>
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}

// ---------------- Timeline ----------------

// Three tones only: people's actions (ink), money milestones (periwinkle), system events (grey).
const TYPE_TONE: Record<string, string> = { ORDER: 'bg-periwinkle', INVOICE: 'bg-periwinkle', PAYMENT: 'bg-periwinkle', SYSTEM: 'bg-slate-300', SOURCE: 'bg-slate-300' };
export function Timeline({ items }: { items?: any[] }) {
  if (!items) return <Loading />;
  if (!items.length) return <Empty title="No activity yet" />;
  return (
    <Card>
      <ol className="relative space-y-4 border-l border-slate-200 pl-5">
        {items.map((a) => (
          <li key={a.id} className="relative">
            <span className={cx('absolute top-1.5 -left-[25px] size-2.5 rounded-full ring-4 ring-white', TYPE_TONE[a.type] ?? 'bg-ink')} aria-hidden />
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-medium text-slate-800">{a.title}</p>
              <p className="text-xs text-slate-400" title={a.at}>
                {fmtDateTime(a.at)}
              </p>
            </div>
            <p className="text-xs text-slate-500">
              {a.type.replace('_', ' ').toLowerCase()} · {a.actorName}
              {a.durationSec ? ` · ${Math.round(a.durationSec / 60)} min` : ''}
            </p>
            {a.notes && <p className="mt-1 text-sm whitespace-pre-line text-slate-600">{a.notes}</p>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

// ---------------- Follow-ups ----------------

function FollowUpsTab({ data, onChanged, onNew }: { data: any; onChanged: () => void; onNew: () => void }) {
  const { busy, run } = useAction();
  return (
    <Card title="Follow-ups" padded={false} actions={data.permissions.activity && <Button size="sm" icon={<Plus className="size-3.5" />} onClick={onNew}>New follow-up</Button>}>
      {data.followUps.length ? (
        <ul className="divide-y divide-slate-100">
          {data.followUps.map((f: any) => {
            const overdue = f.status === 'PENDING' && new Date(f.dueAt) < new Date();
            return (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div>
                  <p className="text-sm font-medium text-slate-800">{f.title}</p>
                  <p className={cx('text-xs', overdue ? 'font-medium text-amber-700' : 'text-slate-500')}>
                    Due {fmtDateTime(f.dueAt)} ({timeAgo(f.dueAt)}) · {f.assigneeName}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {overdue ? <Badge tone="amber">Overdue</Badge> : <StatusBadge status={f.status} />}
                  {f.status === 'PENDING' && data.permissions.activity && (
                    <>
                      <Button size="sm" icon={<Check className="size-3.5" />} loading={busy === f.id} onClick={() => run(f.id, () => patch(`/follow-ups/${f.id}`, { status: 'COMPLETED' }), 'Follow-up completed').then(onChanged)}>
                        Done
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => run(f.id + 'c', () => patch(`/follow-ups/${f.id}`, { status: 'CANCELLED' }), 'Follow-up cancelled').then(onChanged)}>
                        Cancel
                      </Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty title="No follow-ups scheduled" />
      )}
    </Card>
  );
}

// ---------------- Survey ----------------

export function SurveyForm({ survey, canEdit, onSaved }: { survey: any; canEdit: boolean; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<any>({});
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    setF({
      roofType: survey.roofType || '', usableAreaSqft: survey.usableAreaSqft ?? '', shading: survey.shading || '', monthlyUnits: survey.monthlyUnits ?? '', bill: paiseToRupees(survey.billAmountPaise),
      proposedKw: survey.proposedKw ?? '', feasibility: survey.feasibility ?? '', notes: survey.notes ?? '', photosNote: survey.photosNote ?? '',
    });
  }, [survey]);
  const up = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = async (complete: boolean) => {
    setBusy(complete ? 'complete' : 'save');
    try {
      await patch(`/surveys/${survey.id}`, {
        roofType: f.roofType, usableAreaSqft: f.usableAreaSqft === '' ? null : Number(f.usableAreaSqft), shading: f.shading, monthlyUnits: f.monthlyUnits === '' ? null : Number(f.monthlyUnits),
        billAmountPaise: f.bill ? rupeesToPaise(f.bill) : null, proposedKw: f.proposedKw === '' ? null : Number(f.proposedKw), feasibility: f.feasibility || null, notes: f.notes, photosNote: f.photosNote,
        ...(complete ? { status: 'COMPLETED' } : {}),
      });
      toast.success(complete ? 'Survey marked completed' : 'Survey saved');
      onSaved();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  const ro = !canEdit || survey.status !== 'PLANNED';
  const estGen = f.proposedKw ? Math.round(Number(f.proposedKw) * 4 * 30) : null;
  return (
    <div>
      <fieldset disabled={ro} className="grid gap-3 sm:grid-cols-3">
        <Field label="Roof type">
          <select className="input" value={f.roofType} onChange={up('roofType')}>
            <option value="">Select…</option>
            {ROOF_TYPES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
        <Field label="Usable area (sq ft)">
          <input className="input" type="number" value={f.usableAreaSqft} onChange={up('usableAreaSqft')} />
        </Field>
        <Field label="Shading">
          <select className="input" value={f.shading} onChange={up('shading')}>
            <option value="">Select…</option>
            {SHADING_LEVELS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
        <Field label="Monthly units (kWh)">
          <input className="input" type="number" value={f.monthlyUnits} onChange={up('monthlyUnits')} />
        </Field>
        <Field label="Electricity bill (₹ / month)">
          <input className="input" type="number" value={f.bill} onChange={up('bill')} />
        </Field>
        <Field label="Proposed capacity (kW)">
          <input className="input" type="number" step={0.5} value={f.proposedKw} onChange={up('proposedKw')} />
        </Field>
        <Field label="Feasibility">
          <select className="input" value={f.feasibility} onChange={up('feasibility')}>
            <option value="">Select…</option>
            {FEASIBILITY.map((r) => (
              <option key={r} value={r}>
                {r.replace(/_/g, ' ').toLowerCase()}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Photos note" className="sm:col-span-2" hint="Upload photos in the Documents tab (Rooftop photos)">
          <input className="input" value={f.photosNote} onChange={up('photosNote')} />
        </Field>
        <Field label="Notes" className="sm:col-span-3">
          <textarea className="input min-h-16" value={f.notes} onChange={up('notes')} />
        </Field>
      </fieldset>
      {estGen && (
        <p className="mt-3 rounded-lg bg-slate-50 p-2 text-xs text-slate-500">
          Illustrative only: ~{estGen} kWh/month at 4 kWh/kW/day. No generation or savings guarantee is implied.
        </p>
      )}
      {!ro && (
        <div className="mt-4 flex gap-2">
          <Button loading={busy === 'save'} onClick={() => save(false)}>
            Save
          </Button>
          <Button variant="primary" loading={busy === 'complete'} onClick={() => save(true)}>
            Mark survey completed
          </Button>
        </div>
      )}
    </div>
  );
}

function SurveyTab({ data, onChanged }: { data: any; onChanged: () => void }) {
  const { lead, permissions: p } = data;
  const { data: dir } = useDirectory();
  const toast = useToast();
  const [plan, setPlan] = useState({ surveyorId: '', at: toLocalInput(new Date(Date.now() + 86400000).toISOString()).slice(0, 11) + '11:00', address: '' });
  const [waive, setWaive] = useState(false);
  const [busy, setBusy] = useState(false);
  const survey = data.surveys.find((s: any) => s.status !== 'WAIVED') ?? data.surveys[0];
  if (survey) {
    return (
      <Card
        title={
          <span className="flex items-center gap-2">
            Site survey <StatusBadge status={survey.status} />
          </span>
        }
        subtitle={survey.status === 'WAIVED' ? `Waived: ${survey.waiveReason}` : `Surveyor: ${survey.surveyorName ?? 'Not assigned'} · Appointment ${fmtDateTime(survey.appointmentAt)}${survey.completedAt ? ` · completed ${fmtDateTime(survey.completedAt)}` : ''}`}
      >
        {survey.status === 'WAIVED' ? <p className="text-sm text-slate-600">The manager waived the site visit; the lead can proceed to quotation.</p> : <SurveyForm survey={survey} canEdit={p.surveyUpdate} onSaved={onChanged} />}
      </Card>
    );
  }
  return (
    <Card title="Plan a site survey" subtitle="Moves a qualified lead to the Site survey stage">
      {!p.survey ? (
        <p className="text-sm text-slate-500">You do not have permission to plan surveys for this lead.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Surveyor">
            <select className="input" value={plan.surveyorId} onChange={(e) => setPlan({ ...plan, surveyorId: e.target.value })}>
              <option value="">Assign later</option>
              {dir?.users.filter((u) => u.fieldRole).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Appointment (IST)">
            <input className="input" type="datetime-local" value={plan.at} onChange={(e) => setPlan({ ...plan, at: e.target.value })} />
          </Field>
          <Field label="Address" hint={`Default: ${lead.address || 'lead address (not set)'}`}>
            <input className="input" value={plan.address} onChange={(e) => setPlan({ ...plan, address: e.target.value })} />
          </Field>
          <div className="flex gap-2 sm:col-span-3">
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await post('/surveys', { leadId: lead.id, surveyorId: plan.surveyorId || null, appointmentAt: fromLocalInput(plan.at), address: plan.address || undefined });
                  toast.success('Survey planned — surveyor notified');
                  onChanged();
                } catch (e) {
                  toast.error(e);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Plan survey
            </Button>
            {p.surveyWaive && <Button onClick={() => setWaive(true)}>Waive survey (manager)</Button>}
          </div>
        </div>
      )}
      <ReasonModal
        open={waive}
        title="Waive site survey"
        confirmLabel="Waive survey"
        onClose={() => setWaive(false)}
        onConfirm={async (reason) => {
          try {
            await post(`/leads/${lead.id}/survey-waiver`, { reason });
            toast.success('Survey waived');
            setWaive(false);
            onChanged();
          } catch (e) {
            toast.error(e);
          }
        }}
      />
    </Card>
  );
}

// ---------------- Documents ----------------

function DocumentsTab({ data, onChanged }: { data: any; onChanged: () => void }) {
  const { me } = useAuth();
  const toast = useToast();
  const { lead, permissions: p } = data;
  const allowed = DOC_CATEGORIES.filter((c) => me?.role.documentCategories === 'ALL' || (me?.role.documentCategories as string[]).includes(c));
  const [category, setCategory] = useState<DocCategory>('ELECTRICITY_BILL');
  const [file, setFile] = useState<File | null>(null);
  const [replaceFor, setReplaceFor] = useState<any>(null);
  const [rejecting, setRejecting] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const upload = async (f: File, documentId?: string, cat?: string) => {
    const fd = new FormData();
    fd.append('leadId', lead.id);
    fd.append('category', cat ?? category);
    if (documentId) fd.append('documentId', documentId);
    fd.append('file', f);
    setBusy('upload');
    try {
      await api('/documents', { method: 'POST', form: fd });
      toast.success('Uploaded — pending review');
      setFile(null);
      setReplaceFor(null);
      onChanged();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  const review = async (doc: any, decision: 'APPROVED' | 'REJECTED', note = '') => {
    setBusy(doc.id);
    try {
      await post(`/documents/${doc.id}/review`, { decision, note });
      toast.success(decision === 'APPROVED' ? 'Document approved' : 'Document rejected — uploader notified');
      setRejecting(null);
      onChanged();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-5">
        <Card title="Required before order" subtitle="Configured in Settings → Documents">
          <ul className="space-y-2">
            {data.requiredDocs.map((c: DocCategory) => {
              const d = data.documents.find((x: any) => x.category === c);
              return (
                <li key={c} className="flex items-center justify-between gap-2 text-sm">
                  <span>{DOC_CATEGORY_LABELS[c]}</span>
                  {d ? <StatusBadge status={d.status} /> : <Badge tone="red">Missing</Badge>}
                </li>
              );
            })}
          </ul>
        </Card>
        {p.upload && (
          <Card title="Upload document" subtitle="PDF, JPEG or PNG · max 10 MB · private storage">
            <div className="space-y-3">
              <Field label="Category">
                <select className="input" value={category} onChange={(e) => setCategory(e.target.value as DocCategory)}>
                  {allowed.map((c) => (
                    <option key={c} value={c}>
                      {DOC_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="File">
                <input className="input" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </Field>
              <Button variant="primary" icon={<Upload className="size-4" />} disabled={!file} loading={busy === 'upload'} onClick={() => file && upload(file)}>
                Upload
              </Button>
              <p className="text-[11px] text-slate-400">Demo files are in the project's demo-files folder (fictional).</p>
            </div>
          </Card>
        )}
      </div>
      <Card title="Documents" className="lg:col-span-2" padded={false}>
        {data.documents.length ? (
          <ul className="divide-y divide-slate-100">
            {data.documents.map((d: any) => {
              const cur = d.versions[d.versions.length - 1];
              return (
                <li key={d.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-3">
                      <FileText className="mt-0.5 size-5 text-slate-400" />
                      <div>
                        <p className="text-sm font-medium text-slate-800">{DOC_CATEGORY_LABELS[d.category as DocCategory]}</p>
                        <p className="text-xs text-slate-500">
                          v{d.currentVersion} · {cur.originalName} · {(cur.size / 1024).toFixed(0)} KB · {cur.uploaderName} · {fmtDateTime(cur.uploadedAt)}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={d.status} />
                      <a className="inline-flex items-center gap-1 text-xs font-medium link" href={`/api/v1/documents/${d.id}/download?inline=1`} target="_blank" rel="noreferrer">
                        <Download className="size-3.5" /> View
                      </a>
                      {p.review && d.status === 'PENDING_REVIEW' && (
                        <>
                          <Button size="sm" variant="subtle" loading={busy === d.id} onClick={() => review(d, 'APPROVED')}>
                            Approve
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => setRejecting(d)}>
                            Reject
                          </Button>
                        </>
                      )}
                      {p.upload && d.status === 'REJECTED' && (
                        <Button size="sm" icon={<RefreshCw className="size-3.5" />} onClick={() => setReplaceFor(d)}>
                          Upload replacement
                        </Button>
                      )}
                    </div>
                  </div>
                  {d.versions.length > 0 && (
                    <details className="mt-2 ml-8">
                      <summary className="cursor-pointer text-xs text-slate-500">Version & review history ({d.versions.length})</summary>
                      <ul className="mt-2 space-y-1">
                        {[...d.versions].reverse().map((v: any) => (
                          <li key={v.version} className="text-xs text-slate-600">
                            <a className="link" href={`/api/v1/documents/${d.id}/download?version=${v.version}`}>
                              v{v.version}
                            </a>{' '}
                            · {v.status.replace('_', ' ').toLowerCase()}
                            {v.reviewerName && ` by ${v.reviewerName}`}
                            {v.reviewNote && ` — “${v.reviewNote}”`} · {fmtDateTime(v.uploadedAt)}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty title="No documents yet" hint="Upload the customer's electricity bill to unlock order confirmation." />
        )}
      </Card>
      <ReasonModal open={!!rejecting} title="Reject document" confirmLabel="Reject" danger onClose={() => setRejecting(null)} onConfirm={(r) => review(rejecting, 'REJECTED', r)} />
      <Modal open={!!replaceFor} onClose={() => setReplaceFor(null)} title="Upload replacement version" size="sm">
        <p className="mb-3 text-sm text-slate-600">Previous versions and the rejection reason are kept in history.</p>
        <input className="input" type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], replaceFor.id, replaceFor.category)} />
      </Modal>
    </div>
  );
}

// ---------------- Quotations / order ----------------

function QuotesTab({ data }: { data: any }) {
  const nav = useNavigate();
  const canCreate = data.permissions.quote && ['QUALIFIED', 'SURVEY', 'QUOTATION_SENT', 'NEGOTIATION'].includes(data.lead.stage);
  return (
    <Card
      title="Quotations"
      padded={false}
      actions={
        canCreate && (
          <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => nav(`/quotations/new?leadId=${data.lead.id}`)}>
            Prepare quotation
          </Button>
        )
      }
    >
      {data.quotations.length ? (
        <table className="w-full">
          <thead className="bg-slate-50">
            <tr>
              {['Quote', 'Status', 'Capacity', 'Discount', 'Total', 'Valid until', ''].map((h) => (
                <th key={h} className="th">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.quotations.map((q: any) => (
              <tr key={q.id}>
                <td className="td font-medium">
                  {q.quoteNo} <span className="text-slate-400">v{q.version}</span>
                </td>
                <td className="td">
                  <StatusBadge status={q.status} />
                  {q.supersededById && <span className="ml-1 text-[11px] text-slate-400">superseded</span>}
                </td>
                <td className="td">{q.capacityKw} kW</td>
                <td className="td">{q.discountBps / 100}%</td>
                <td className="td font-medium tabular-nums">{formatINR(q.totalPaise)}</td>
                <td className="td">{fmtDate(q.validUntil)}</td>
                <td className="td text-right">
                  <Link to={`/quotations/${q.id}`} className="text-sm font-medium link">
                    Open
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty title="No quotations yet" hint={canCreate ? 'Create one from the configured price list.' : 'Qualify the lead to start a quotation.'} />
      )}
    </Card>
  );
}

function OrderTab({ order }: { order: any }) {
  return (
    <Card title={`Order ${order.orderNo}`} actions={<Link to={`/orders/${order.id}`} className="text-sm font-medium link">Open order →</Link>}>
      <dl className="grid gap-4 sm:grid-cols-4">
        <KV label="Order status">
          <StatusBadge status={order.status} />
        </KV>
        <KV label="Installation">
          <StatusBadge status={order.projectStatus} />
        </KV>
        <KV label="Order value">{formatINR(order.totalPaise)}</KV>
        <KV label="Balance">{formatINR(order.balancePaise)}</KV>
      </dl>
      {order.blockers.length > 0 && (
        <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Closure blockers</p>
          <ul className="mt-1 list-disc pl-5">
            {order.blockers.map((b: string) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

// ---------------- Modals ----------------

function LogCallModal({ open, lead, followUps, onClose, onDone }: { open: boolean; lead: any; followUps: any[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const pending = followUps.filter((f) => f.status === 'PENDING');
  const init = () => ({ type: 'CALL', outcome: 'CONNECTED', minutes: '3', notes: '', at: toLocalInput(new Date().toISOString()), schedule: true, fuTitle: 'Follow-up call', fuAt: toLocalInput(new Date(Date.now() + 86400000).toISOString()), complete: pending[0]?.id ?? '' });
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setF(init());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const submit = async () => {
    setBusy(true);
    try {
      await post(`/leads/${lead.id}/activities`, {
        type: f.type, outcome: f.type === 'CALL' ? f.outcome : undefined, durationSec: f.type === 'CALL' && f.minutes ? Math.round(Number(f.minutes) * 60) : undefined, notes: f.notes, at: fromLocalInput(f.at),
        nextFollowUp: f.schedule ? { title: f.fuTitle, dueAt: fromLocalInput(f.fuAt) } : null, completeFollowUpId: f.complete || undefined,
      });
      toast.success(f.type === 'CALL' ? 'Call logged' : 'Note added');
      onClose();
      onDone();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Log call or note"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <p className="mb-3 rounded-lg bg-slate-50 p-2 text-xs text-slate-500">Call the customer from your phone ({lead.phone ?? 'no phone'}). The POC never places real calls.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Type">
          <select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            <option value="CALL">Call</option>
            <option value="NOTE">Note</option>
          </select>
        </Field>
        <Field label="When (IST)">
          <input className="input" type="datetime-local" value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} />
        </Field>
        {f.type === 'CALL' && (
          <>
            <Field label="Outcome">
              <select className="input" value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}>
                {CALL_OUTCOMES.map((o) => (
                  <option key={o} value={o}>
                    {CALL_OUTCOME_LABELS[o]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Duration (minutes, optional)">
              <input className="input" type="number" min={0} value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} />
            </Field>
          </>
        )}
        <Field label="Notes" className="sm:col-span-2">
          <textarea className="input min-h-20" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="What did the customer say? Requirement, roof, bill, objections…" />
        </Field>
        {pending.length > 0 && (
          <Field label="Mark a pending follow-up as done" className="sm:col-span-2">
            <select className="input" value={f.complete} onChange={(e) => setF({ ...f, complete: e.target.value })}>
              <option value="">— none —</option>
              {pending.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} (due {fmtDateTime(p.dueAt)})
                </option>
              ))}
            </select>
          </Field>
        )}
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={f.schedule} onChange={(e) => setF({ ...f, schedule: e.target.checked })} /> Schedule next follow-up
        </label>
        {f.schedule && (
          <>
            <Field label="Follow-up title">
              <input className="input" value={f.fuTitle} onChange={(e) => setF({ ...f, fuTitle: e.target.value })} />
            </Field>
            <Field label="Due (IST)">
              <input className="input" type="datetime-local" value={f.fuAt} onChange={(e) => setF({ ...f, fuAt: e.target.value })} />
            </Field>
          </>
        )}
      </div>
    </Modal>
  );
}

function StageModal({ open, data, onClose, onDone }: { open: boolean; data: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { lead, permissions: p } = data;
  const [correction, setCorrection] = useState(false);
  const [to, setTo] = useState<LeadStage | ''>('');
  const [note, setNote] = useState('');
  const [lostReason, setLostReason] = useState('');
  const [fuAt, setFuAt] = useState(toLocalInput(new Date(Date.now() + 7 * 86400000).toISOString()));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setTo('');
      setNote('');
      setCorrection(false);
      setLostReason('');
    }
  }, [open]);
  const options: { to: LeadStage; missing: string[] }[] = correction ? LEAD_STAGES.filter((s) => s !== 'WON' && s !== lead.stage).map((s) => ({ to: s, missing: [] })) : data.transitions;
  const chosen = options.find((o) => o.to === to);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Change stage"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!to || (chosen?.missing.length ?? 0) > 0}
            onClick={async () => {
              setBusy(true);
              try {
                await post(`/leads/${lead.id}/transition`, { to, note, lostReason: lostReason || undefined, nextFollowUpAt: ['NURTURE', 'NEGOTIATION'].includes(to) ? fromLocalInput(fuAt) : undefined, correction, version: lead.version });
                toast.success(`Moved to ${STAGE_LABELS[to as LeadStage]}`);
                onClose();
                onDone();
              } catch (e) {
                toast.error(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Update stage
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-slate-600">
          Current: <StageBadge stage={lead.stage} />. WON is reached only by accepting a quotation.
        </p>
        <div className="space-y-1.5">
          {options.length === 0 && <p className="text-sm text-slate-500">No further transitions from this stage.</p>}
          {options.map((o) => (
            <label key={o.to} className={cx('flex cursor-pointer items-start gap-2 rounded-lg border p-2.5', to === o.to ? 'border-ink bg-periwinkle-soft/60' : 'border-slate-200', o.missing.length > 0 && 'opacity-70')}>
              <input type="radio" name="stage" className="mt-1" checked={to === o.to} onChange={() => setTo(o.to)} />
              <span>
                <StageBadge stage={o.to} />
                {o.missing.length > 0 && <span className="mt-1 block text-xs text-amber-700">Needs: {o.missing.join(', ')}</span>}
              </span>
            </label>
          ))}
        </div>
        {to === 'LOST' && (
          <Field label="Lost reason *">
            <select className="input" value={lostReason} onChange={(e) => setLostReason(e.target.value)}>
              <option value="">Select…</option>
              {LOST_REASONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </Field>
        )}
        {(to === 'NURTURE' || to === 'NEGOTIATION') && (
          <Field label="Next follow-up (required)">
            <input className="input" type="datetime-local" value={fuAt} onChange={(e) => setFuAt(e.target.value)} />
          </Field>
        )}
        <Field label={correction || to === 'LOST' ? 'Note / reason *' : 'Note'}>
          <textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {p.correction && (
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={correction} onChange={(e) => (setCorrection(e.target.checked), setTo(''))} /> Manager correction (any stage, reason audited)
          </label>
        )}
      </div>
    </Modal>
  );
}

function AssignModal({ open, data, onClose, onDone }: { open: boolean; data: any; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [owner, setOwner] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const lead = data.lead;
  const go = async (body: any, key: string) => {
    setBusy(key);
    try {
      const r = await post(`/leads/${lead.id}/assign`, body);
      toast.success(r.assignmentStatus === 'ASSIGNED' ? `Assigned to ${r.lead.ownerName}` : 'Still no eligible employee — lead remains in the unassigned queue');
      onClose();
      onDone();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={lead.ownerId ? 'Reassign lead' : 'Assign lead'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {!lead.ownerId && (
            <Button loading={busy === 'auto'} onClick={() => go({ auto: true }, 'auto')}>
              Retry auto-assignment
            </Button>
          )}
          <Button variant="primary" loading={busy === 'manual'} disabled={!owner || (!!lead.ownerId && reason.trim().length < 3)} onClick={() => go({ ownerId: owner, reason }, 'manual')}>
            Assign
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        {data.assignable.map((u: any) => (
          <label key={u.id} className={cx('flex cursor-pointer items-center justify-between gap-2 rounded-lg border p-2.5', owner === u.id ? 'border-ink bg-periwinkle-soft/60' : 'border-slate-200')}>
            <span className="flex items-center gap-2">
              <input type="radio" name="owner" checked={owner === u.id} disabled={u.id === lead.ownerId} onChange={() => setOwner(u.id)} />
              <span>
                <span className="block text-sm font-medium text-slate-800">
                  {u.name} {u.id === lead.ownerId && <span className="text-xs text-slate-400">(current)</span>}
                </span>
                <span className="block text-xs text-slate-500">
                  {u.open}/{u.capacity} open leads
                </span>
              </span>
            </span>
            {u.eligible ? <Badge tone="green">Eligible for auto</Badge> : <Badge tone="amber">{u.reason}</Badge>}
          </label>
        ))}
      </div>
      <Field label={lead.ownerId ? 'Reason *' : 'Reason'} className="mt-3" hint="Notes, history and the first-contact SLA clock are preserved.">
        <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Modal>
  );
}

function FollowUpModal({ open, leadId, onClose, onDone }: { open: boolean; leadId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ title: 'Follow-up call', dueAt: toLocalInput(new Date(Date.now() + 86400000).toISOString()), notes: '' });
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Schedule follow-up"
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await post('/follow-ups', { leadId, title: f.title, dueAt: fromLocalInput(f.dueAt), notes: f.notes });
                toast.success('Follow-up scheduled');
                onClose();
                onDone();
              } catch (e) {
                toast.error(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Schedule
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Title">
          <input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Field>
        <Field label="Due (IST)">
          <input className="input" type="datetime-local" value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} />
        </Field>
        <Field label="Notes">
          <textarea className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

function OpportunityModal({ open, leadId, onClose }: { open: boolean; leadId: string; onClose: () => void }) {
  const toast = useToast();
  const nav = useNavigate();
  return (
    <ReasonModal
      open={open}
      title="New opportunity for existing customer"
      label="Requirement (e.g. add 2 kW, battery backup)"
      confirmLabel="Create opportunity"
      onClose={onClose}
      onConfirm={async (note) => {
        try {
          const l = await post(`/leads/${leadId}/opportunity`, { note });
          toast.success(`Linked opportunity ${l.leadNo} created`);
          onClose();
          nav(`/leads/${l.id}`);
        } catch (e) {
          toast.error(e);
        }
      }}
    />
  );
}
