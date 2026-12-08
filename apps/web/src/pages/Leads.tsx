import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight, Columns3, Download, List, Plus, Search, SlidersHorizontal, Upload, UserCog, Clock } from 'lucide-react';
import { LEAD_SOURCES, LEAD_STAGES, OPEN_STAGES, SOURCE_LABELS, STAGE_LABELS, type LeadSource, type LeadStage } from '@solar/shared';
import { api, ApiError, del, post, useApi } from '../lib/api';
import { useAuth, useToast } from '../lib/app';
import { download, fmtDate, fmtDateTime, timeAgo } from '../lib/format';
import { Badge, Button, Card, cx, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Pagination, ReasonModal, RowActions, StageBadge, useAction, useIsPhone, ViewButton, DangerButton } from '../components/ui';

export type Directory = {
  users: { id: string; name: string; employeeCode: string; roleKey: string; roleName: string; receivesLeads: boolean; fieldRole: boolean }[];
  branches: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  roles: { id: string; name: string; key: string }[];
};
export const useDirectory = () => useApi<Directory>('/directory');

const FILTER_KEYS = ['q', 'stage', 'source', 'ownerId', 'branchId', 'from', 'to', 'sla', 'redistribute', 'won'];

export function LeadsPage({ mine = false }: { mine?: boolean }) {
  const { can, scope } = useAuth();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<'table' | 'kanban'>('table');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [modal, setModal] = useState<null | 'create' | 'import' | 'bulk'>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [deleting, setDeleting] = useState<any>(null);
  const phone = useIsPhone();
  const { data: dir } = useDirectory();
  const page = Number(params.get('page') ?? 1);

  const query = useMemo(() => {
    const p = new URLSearchParams();
    for (const k of FILTER_KEYS) if (params.get(k)) p.set(k, params.get(k)!);
    if (mine) p.set('mine', 'true');
    return p;
  }, [params, mine]);
  const listUrl = view === 'kanban' ? `/leads?${query}&view=kanban` : `/leads?${query}&page=${page}&pageSize=20`;
  const { data, error, loading, reload } = useApi<any>(listUrl);

  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    p.delete('page');
    setParams(p);
  };
  const canAssign = ['all', 'team'].includes(scope('leads', 'assign'));
  const activeFilters = FILTER_KEYS.filter((k) => params.get(k));
  const salesUsers = dir?.users.filter((u) => u.receivesLeads) ?? [];

  return (
    <div>
      <PageHeader
        title={mine ? 'My Leads' : 'Leads'}
        subtitle={mine ? 'Leads assigned to you. Call customers from your phone, then log the outcome here.' : 'All enquiries in your scope, from every source.'}
        actions={
          <>
            {can('leads', 'export') && (
              <Button icon={<Download className="size-4" />} aria-label="Export CSV" title="Export CSV" onClick={() => download(`/api/v1/leads/export?${query}`)}>
                <span className="hidden sm:inline">Export CSV</span>
              </Button>
            )}
            {canAssign && (
              <Button icon={<Upload className="size-4" />} aria-label="Import CSV" title="Import CSV" onClick={() => setModal('import')}>
                <span className="hidden sm:inline">Import CSV</span>
              </Button>
            )}
            {can('leads', 'create') && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setModal('create')}>
                New lead
              </Button>
            )}
          </>
        }
      />

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
          <div className="relative min-w-0 flex-1 md:min-w-56">
            <Search className="absolute top-2.5 left-2.5 size-4 text-slate-400" />
            <input className="input pl-8" placeholder="Search name, phone, email, lead no…" defaultValue={params.get('q') ?? ''} onKeyDown={(e) => e.key === 'Enter' && set('q', (e.target as HTMLInputElement).value)} aria-label="Search leads" />
          </div>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            aria-label="Filters"
            className={cx('relative flex size-9 shrink-0 items-center justify-center rounded-full md:hidden', showFilters ? 'bg-ink text-white' : 'glass-chip text-ink')}
          >
            <SlidersHorizontal className="size-4" />
            {activeFilters.length > 0 && <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-volt text-[10px] font-semibold text-ink">{activeFilters.length}</span>}
          </button>
          <div className={cx('max-md:order-last max-md:grid max-md:w-full max-md:grid-cols-2 max-md:gap-2 md:contents', !showFilters && 'max-md:hidden')}>
          <select className="input w-auto" value={params.get('stage') ?? ''} onChange={(e) => set('stage', e.target.value)} aria-label="Stage">
            <option value="">All stages</option>
            <option value="OPEN">Open (not won/lost)</option>
            {LEAD_STAGES.map((s) => (
              <option key={s} value={s}>
                {STAGE_LABELS[s]}
              </option>
            ))}
          </select>
          <select className="input w-auto" value={params.get('source') ?? ''} onChange={(e) => set('source', e.target.value)} aria-label="Source">
            <option value="">All sources</option>
            {LEAD_SOURCES.map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABELS[s]}
              </option>
            ))}
          </select>
          {!mine && (
            <select className="input w-auto" value={params.get('ownerId') ?? ''} onChange={(e) => set('ownerId', e.target.value)} aria-label="Owner">
              <option value="">All owners</option>
              <option value="unassigned">Unassigned queue</option>
              {salesUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          )}
          {!mine && dir && dir.branches.length > 1 && (
            <select className="input w-auto" value={params.get('branchId') ?? ''} onChange={(e) => set('branchId', e.target.value)} aria-label="Branch">
              <option value="">All branches</option>
              {dir.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          <input type="date" className="input w-full md:w-36" value={params.get('from') ?? ''} onChange={(e) => set('from', e.target.value)} aria-label="Created from" />
          <input type="date" className="input w-full md:w-36" value={params.get('to') ?? ''} onChange={(e) => set('to', e.target.value)} aria-label="Created to" />
          </div>
          <div className="glass-chip ml-auto flex rounded-full p-1">
            <button className={cx('rounded-full p-1.5', view === 'table' ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink')} onClick={() => setView('table')} aria-label="Table view" aria-pressed={view === 'table'}>
              <List className="size-4" />
            </button>
            <button className={cx('rounded-full p-1.5', view === 'kanban' ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink')} onClick={() => setView('kanban')} aria-label="Kanban view" aria-pressed={view === 'kanban'}>
              <Columns3 className="size-4" />
            </button>
          </div>
        </div>
        {(activeFilters.length > 0 || selected.size > 0) && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/70 px-3 py-2 text-xs">
            {activeFilters.map((k) => (
              <Badge key={k} tone="green">
                {k === 'sla' ? 'SLA overdue' : k === 'redistribute' ? 'Needs redistribution' : k === 'won' ? 'Won' : k === 'ownerId' && params.get(k) === 'unassigned' ? 'Unassigned' : `${k}: ${params.get(k)}`}
                <button onClick={() => set(k, '')} aria-label={`Clear ${k}`} className="ml-0.5">
                  ×
                </button>
              </Badge>
            ))}
            {activeFilters.length > 0 && (
              <button className="text-slate-500 hover:underline" onClick={() => setParams(new URLSearchParams())}>
                Clear all
              </button>
            )}
            {selected.size > 0 && (
              <div className="ml-auto flex items-center gap-2">
                <span className="text-slate-600">{selected.size} selected</span>
                <Button size="sm" icon={<UserCog className="size-3.5" />} onClick={() => setModal('bulk')}>
                  Reassign
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                  Clear
                </Button>
              </div>
            )}
          </div>
        )}
        <ErrorBox error={error} onRetry={reload} />
        {loading && !data && <Loading />}
        {data && view === 'table' && (
          <>
            {data.items.length && phone ? (
              <ul className="divide-y divide-slate-100">
                {data.items.map((l: any) => (
                  <li key={l.id}>
                    <Link to={`/leads/${l.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-white/40">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-sm font-medium text-ink">{l.fullName}</p>
                          <StageBadge stage={l.stage} />
                        </div>
                        <p className="truncate text-xs text-ink-muted tabular-nums">
                          {l.leadNo} · {l.city || '—'}
                          {l.requirementKw ? ` · ${l.requirementKw} kW` : ''} · {SOURCE_LABELS[l.source as LeadSource]}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                          {l.ownerName ? <span>{l.ownerName}</span> : <Badge tone="amber">Unassigned</Badge>}
                          <span aria-hidden>·</span>
                          <span>{timeAgo(l.createdAt)}</span>
                          {l.slaBreached && (
                            <Badge tone="red">
                              <Clock className="size-3" /> SLA missed
                            </Badge>
                          )}
                          {l.needsRedistribution && <Badge tone="amber">Redistribute</Badge>}
                        </div>
                      </div>
                      <ChevronRight className="size-4 shrink-0 text-ink-subtle" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : data.items.length ? (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-slate-50">
                    <tr>
                      {canAssign && !mine && (
                        <th className="th w-8">
                          <input
                            type="checkbox"
                            aria-label="Select all"
                            checked={data.items.length > 0 && data.items.every((l: any) => selected.has(l.id))}
                            onChange={(e) => setSelected(e.target.checked ? new Set(data.items.filter((l: any) => !['WON', 'LOST'].includes(l.stage)).map((l: any) => l.id)) : new Set())}
                          />
                        </th>
                      )}
                      <th className="th">Lead</th>
                      <th className="th">Source</th>
                      <th className="th">Stage</th>
                      <th className="th">Owner</th>
                      <th className="th">Need</th>
                      <th className="th">Next follow-up</th>
                      <th className="th">Created</th>
                      <th className="th text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.items.map((l: any) => (
                      <tr key={l.id} className="hover:bg-slate-50/70">
                        {canAssign && !mine && (
                          <td className="td">
                            <input
                              type="checkbox"
                              aria-label={`Select ${l.fullName}`}
                              disabled={['WON', 'LOST'].includes(l.stage)}
                              checked={selected.has(l.id)}
                              onChange={(e) => {
                                const s = new Set(selected);
                                if (e.target.checked) s.add(l.id);
                                else s.delete(l.id);
                                setSelected(s);
                              }}
                            />
                          </td>
                        )}
                        <td className="td">
                          <Link to={`/leads/${l.id}`} className="font-medium text-ink row-link">
                            {l.fullName}
                          </Link>
                          <p className="text-xs text-slate-500">
                            {l.leadNo} · {l.phone ?? l.email} · {l.city || '—'}
                          </p>
                        </td>
                        <td className="td">
                          <p>{SOURCE_LABELS[l.source as LeadSource]}</p>
                          {l.touchpointCount > 1 && <p className="text-xs text-ink-muted">+{l.touchpointCount - 1} repeat enquiry</p>}
                        </td>
                        <td className="td">
                          <div className="flex flex-col items-start gap-1">
                            <StageBadge stage={l.stage} />
                            {l.slaBreached && (
                              <Badge tone="red">
                                <Clock className="size-3" /> SLA missed
                              </Badge>
                            )}
                            {l.needsRedistribution && <Badge tone="amber">Redistribute</Badge>}
                          </div>
                        </td>
                        <td className="td">{l.ownerName ?? <Badge tone="amber">Unassigned</Badge>}</td>
                        <td className="td tabular-nums">{l.requirementKw ? `${l.requirementKw} kW` : '—'}</td>
                        <td className={cx('td', l.nextFollowUpAt && new Date(l.nextFollowUpAt) < new Date() && 'font-medium text-amber-700')}>{l.nextFollowUpAt ? fmtDateTime(l.nextFollowUpAt) : '—'}</td>
                        <td className="td text-slate-500" title={fmtDateTime(l.createdAt)}>
                          {timeAgo(l.createdAt)}
                        </td>
                        <td className="td">
                          <RowActions>
                            <ViewButton to={`/leads/${l.id}`} />
                            {can('leads', 'delete') && (
                              <DangerButton
                                kind="delete"
                                disabled={l.history.length > 0}
                                title={l.history.length ? `Has ${l.history.join(', ')}. Mark it Lost instead so the history is kept.` : 'Delete this lead permanently'}
                                onClick={() => setDeleting(l)}
                              />
                            )}
                          </RowActions>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No leads match these filters" hint={mine ? 'New leads are auto-assigned to you in rotation.' : 'Clear filters or simulate a lead from Integrations.'} />
            )}
            {data.total > 0 && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={(p) => setParams((x) => (x.set('page', String(p)), x))} />}
          </>
        )}
        {data && view === 'kanban' && <Kanban items={data.items} />}
      </Card>

      <DeleteLeadModal lead={deleting} onClose={() => setDeleting(null)} onDone={() => (setDeleting(null), setSelected(new Set()), reload())} />
      <CreateLeadModal open={modal === 'create'} onClose={() => setModal(null)} />
      <ImportModal open={modal === 'import'} onClose={() => setModal(null)} onDone={reload} />
      <BulkAssignModal
        open={modal === 'bulk'}
        ids={[...selected]}
        users={salesUsers}
        onClose={() => setModal(null)}
        onDone={() => {
          setSelected(new Set());
          void reload();
        }}
      />
    </div>
  );
}

function Kanban({ items }: { items: any[] }) {
  const cols: LeadStage[] = [...OPEN_STAGES, 'WON', 'LOST'];
  return (
    <div className="flex gap-3 overflow-x-auto p-3">
      {cols.map((s) => {
        const rows = items.filter((l) => l.stage === s);
        return (
          <div key={s} className="w-64 shrink-0 rounded-lg bg-slate-50 p-2">
            <div className="mb-2 flex items-center justify-between px-1">
              <StageBadge stage={s} />
              <span className="text-xs text-slate-500">{rows.length}</span>
            </div>
            <div className="max-h-[62vh] space-y-2 overflow-y-auto">
              {rows.map((l) => (
                <Link key={l.id} to={`/leads/${l.id}`} className="block rounded-2xl bg-white/75 p-3 shadow-sm hover:shadow-[0_0_0_2px_var(--color-ink)]">
                  <p className="text-sm font-medium text-slate-800">{l.fullName}</p>
                  <p className="text-xs text-slate-500">
                    {l.city || '—'} · {SOURCE_LABELS[l.source as LeadSource]}
                    {l.requirementKw ? ` · ${l.requirementKw} kW` : ''}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    {l.ownerName ? <span className="text-[11px] text-slate-600">{l.ownerName}</span> : <Badge tone="amber">Unassigned</Badge>}
                    {l.slaBreached && <Badge tone="red">SLA</Badge>}
                    {l.nextFollowUpAt && <span className="text-[11px] text-slate-400">· {fmtDate(l.nextFollowUpAt)}</span>}
                  </div>
                </Link>
              ))}
              {!rows.length && <p className="px-1 py-4 text-center text-xs text-slate-400">No leads</p>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function CreateLeadModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const empty = { fullName: '', phone: '', email: '', city: 'Lucknow', postalCode: '', systemInterestKw: '3', message: '', campaign: 'Walk-in / referral' };
  const [f, setF] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const up = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    setBusy(true);
    setErrors({});
    try {
      const r = await post('/leads', { ...f, systemInterestKw: f.systemInterestKw ? Number(f.systemInterestKw) : null });
      if (r.ingestionStatus === 'DUPLICATE') toast.info(r.message);
      else toast.success(r.message);
      setF(empty);
      onClose();
      if (r.leadId) nav(`/leads/${r.leadId}`);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) setErrors(e.fieldErrors);
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New lead (manual entry)"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            Create lead
          </Button>
        </>
      }
    >
      <p className="mb-4 text-xs text-slate-500">Duplicates are detected by phone/email. Sales executives own the leads they create; others are auto-assigned.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Full name *" error={errors.fullName} className="sm:col-span-2">
          <input className="input" value={f.fullName} onChange={up('fullName')} />
        </Field>
        <Field label="Mobile" error={errors.phone} hint="Indian mobile, e.g. 90000 12345">
          <input className="input" inputMode="tel" value={f.phone} onChange={up('phone')} />
        </Field>
        <Field label="Email" error={errors.email}>
          <input className="input" type="email" value={f.email} onChange={up('email')} />
        </Field>
        <Field label="City">
          <input className="input" value={f.city} onChange={up('city')} />
        </Field>
        <Field label="PIN code">
          <input className="input" value={f.postalCode} onChange={up('postalCode')} />
        </Field>
        <Field label="System interest (kW)">
          <input className="input" type="number" min={0} step={0.5} value={f.systemInterestKw} onChange={up('systemInterestKw')} />
        </Field>
        <Field label="Campaign / referral">
          <input className="input" value={f.campaign} onChange={up('campaign')} />
        </Field>
        <Field label="Message / notes" className="sm:col-span-2">
          <textarea className="input min-h-16" value={f.message} onChange={up('message')} />
        </Field>
      </div>
    </Modal>
  );
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let cur: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') cur.push(cell), (cell = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      cur.push(cell);
      if (cur.some((x) => x.trim())) rows.push(cur);
      cur = [];
      cell = '';
    } else cell += c;
  }
  cur.push(cell);
  if (cur.some((x) => x.trim())) rows.push(cur);
  const [header, ...body] = rows;
  if (!header) return [];
  const keys = header.map((h) => h.trim());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

const SAMPLE_CSV = `fullName,phone,email,city,systemInterestKw,campaign
Demo Import One,+919000077001,import.one@example.com,Lucknow,3,Exhibition stall
Demo Import Two,9000077002,,Kanpur,5,Exhibition stall
Bad Row,12345,not-an-email,Lucknow,3,Exhibition stall`;

function ImportModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [text, setText] = useState(SAMPLE_CSV);
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const run = async (dryRun: boolean) => {
    const rows = parseCsv(text);
    if (!rows.length) return toast.error('Paste CSV with a header row');
    setBusy(true);
    try {
      const r = await post('/leads/import', { rows, dryRun });
      setPreview(r);
      if (!dryRun) {
        toast.success(`Import complete: ${r.created} lead(s) created, ${r.summary.touchpoint} matched existing, ${r.summary.rejected} rejected`);
        onDone();
        onClose();
        setPreview(null);
      }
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
      size="lg"
      title="Import leads from CSV"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={() => run(true)}>
            Preview
          </Button>
          <Button variant="primary" loading={busy} disabled={!preview || preview.summary.create + preview.summary.touchpoint === 0} onClick={() => run(false)}>
            Import valid rows
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-slate-500">Columns: fullName, phone, email, city, postalCode, systemInterestKw, campaign, message.</p>
          <label className="cursor-pointer text-xs font-medium link">
            Choose file…
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={async (e) => e.target.files?.[0] && (setText(await e.target.files[0].text()), setPreview(null))} />
          </label>
        </div>
        <textarea className="input min-h-32 font-mono text-xs" value={text} onChange={(e) => (setText(e.target.value), setPreview(null))} aria-label="CSV content" />
        {preview && (
          <div className="rounded-lg border border-slate-200">
            <div className="flex gap-4 border-b border-slate-100 px-3 py-2 text-xs">
              <span className="text-success">{preview.summary.create} new</span>
              <span className="text-ink">{preview.summary.touchpoint} match existing</span>
              <span className="text-red-700">{preview.summary.rejected} rejected</span>
            </div>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100">
                {preview.preview.map((r: any) => (
                  <tr key={r.row}>
                    <td className="px-3 py-1.5 text-slate-400">Row {r.row}</td>
                    <td className="px-3 py-1.5">{r.fullName || '—'}</td>
                    <td className="px-3 py-1.5">{r.phone ?? r.email ?? '—'}</td>
                    <td className="px-3 py-1.5">
                      {r.outcome === 'CREATE' && <Badge tone="green">Create</Badge>}
                      {r.outcome === 'TOUCHPOINT' && <Badge tone="violet">Matches {r.duplicateOf}</Badge>}
                      {r.outcome === 'REJECTED' && <span className="text-red-700">{r.errors.join('; ')}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}

function BulkAssignModal({ open, ids, users, onClose, onDone }: { open: boolean; ids: string[]; users: Directory['users']; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [owner, setOwner] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Reassign ${ids.length} lead(s)`}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!owner || reason.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api('/leads/bulk-assign', { method: 'POST', body: { leadIds: ids, ownerId: owner, reason } });
                toast.success(`${r.updated} lead(s) reassigned`);
                onDone();
                onClose();
              } catch (e) {
                toast.error(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Reassign
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="New owner">
          <select className="input" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Select employee…</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Reason" hint="History, notes and timestamps are preserved. Former owner loses access immediately.">
          <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

/** Permanent delete for leads with no commercial history (spam, test or duplicate enquiries). */
export function DeleteLeadModal({ lead, onClose, onDone }: { lead: any; onClose: () => void; onDone: () => void }) {
  const { run } = useAction();
  return (
    <ReasonModal
      open={!!lead}
      title={`Delete ${lead?.leadNo ?? ''}?`}
      confirmLabel="Delete lead"
      danger
      onClose={onClose}
      onConfirm={async (reason) => {
        const r = await run('delete', () => del(`/leads/${lead.id}`, { reason }), `${lead.leadNo} deleted`);
        if (r) onDone();
      }}
    >
      <p className="mb-3 text-sm text-ink-muted">
        <b className="text-ink">{lead?.fullName}</b> and its calls, notes and follow-ups will be removed permanently. Use this for spam, test or duplicate enquiries; for a real
        customer who said no, mark the lead Lost instead.
      </p>
    </ReasonModal>
  );
}
