import { useEffect, useMemo, useState } from 'react';
import { Lock, Plus, RotateCcw, Save, ShieldCheck, Trash2, Zap } from 'lucide-react';
import { DOC_CATEGORIES, DOC_CATEGORY_LABELS, QUOTE_ITEM_KINDS, SCOPE_LABELS, type DocCategory, type Scope } from '@solar/shared';
import { patch, post, useApi } from '../lib/api';
import { useAuth, useToast } from '../lib/app';
import { fmtDateTime, formatINR, paiseToRupees, rupeesToPaise } from '../lib/format';
import { Badge, Button, Card, cx, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Pagination, StatusBadge, useAction } from '../components/ui';
import { useDirectory } from './Leads';

// ======================================================================
// Roles & permission matrix
// ======================================================================

export function RolesPage() {
  const { can, refresh } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any>('/roles');
  const [sel, setSel] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, Scope>>({});
  const [docs, setDocs] = useState<DocCategory[] | 'ALL'>('ALL');
  const [receives, setReceives] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const role = data?.items.find((r: any) => r.id === sel) ?? data?.items[0];
  const editable = can('roles', 'manage') && role?.key !== 'ADMIN';

  useEffect(() => {
    if (!role) return;
    setDraft({ ...role.permissions });
    setDocs(role.documentCategories);
    setReceives(role.receivesLeads);
  }, [role?.id, role?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = role && (JSON.stringify(normalize(draft)) !== JSON.stringify(normalize(role.permissions)) || JSON.stringify(docs) !== JSON.stringify(role.documentCategories) || receives !== role.receivesLeads);

  const save = async () => {
    setBusy(true);
    try {
      await patch(`/roles/${role.id}`, { permissions: draft, documentCategories: docs, receivesLeads: receives });
      toast.success(`${role.name} permissions saved — takes effect on the next request`);
      await reload();
      void refresh();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !data) return <Loading />;
  if (!data) return null;
  const scopes: Scope[] = data.scopes;

  return (
    <div>
      <PageHeader
        title="Roles & permissions"
        subtitle="Deny by default. Each action has a scope; the server enforces it on every request, including record-level checks."
        actions={
          can('roles', 'manage') && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
              New role
            </Button>
          )
        }
      />
      <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
        <Card padded={false} className="self-start">
          <ul className="divide-y divide-slate-100">
            {data.items.map((r: any) => (
              <li key={r.id}>
                <button
                  onClick={() => setSel(r.id)}
                  className={cx('flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm hover:bg-slate-50', r.id === role?.id && 'bg-periwinkle-soft')}
                >
                  <span>
                    <span className="font-medium text-slate-800">{r.name}</span>
                    <span className="block text-xs text-slate-500">
                      {r.userCount} active user{r.userCount === 1 ? '' : 's'}
                    </span>
                  </span>
                  {r.key === 'ADMIN' ? <Lock className="size-3.5 text-slate-400" /> : !r.system && <Badge tone="violet">Custom</Badge>}
                </button>
              </li>
            ))}
          </ul>
        </Card>
        {role && (
          <Card
            title={
              <span className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-ink" /> {role.name}
                {role.key === 'ADMIN' && <Badge>Locked — full access</Badge>}
              </span>
            }
            subtitle={role.description}
            actions={
              editable && (
                <>
                  <Button size="sm" variant="ghost" disabled={!dirty} onClick={() => (setDraft({ ...role.permissions }), setDocs(role.documentCategories), setReceives(role.receivesLeads))}>
                    Discard
                  </Button>
                  <Button size="sm" variant="primary" icon={<Save className="size-3.5" />} disabled={!dirty} loading={busy} onClick={save}>
                    Save changes
                  </Button>
                </>
              )
            }
            padded={false}
          >
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="th w-56">Resource</th>
                    <th className="th">Actions &amp; scope</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.resources.map((res: any) => (
                    <tr key={res.key}>
                      <td className="td align-top font-medium">{res.label}</td>
                      <td className="td">
                        <div className="flex flex-wrap gap-3">
                          {res.actions.map((a: string) => {
                            const k = `${res.key}.${a}`;
                            const v = (draft[k] ?? 'none') as Scope;
                            return (
                              <label key={a} className="flex flex-col gap-1">
                                <span className="text-[11px] font-medium tracking-wide text-slate-500 uppercase">{a.replace('_', ' ')}</span>
                                <select
                                  className={cx('input h-8 w-32 py-0 text-xs', v === 'none' ? 'text-slate-400' : v === 'all' ? 'font-semibold text-ink' : 'text-slate-800')}
                                  value={v}
                                  disabled={!editable}
                                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value as Scope })}
                                >
                                  {scopes.map((s) => (
                                    <option key={s} value={s}>
                                      {SCOPE_LABELS[s]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td className="td align-top font-medium">Document categories</td>
                    <td className="td">
                      <label className="mb-2 flex items-center gap-2 text-sm">
                        <input type="checkbox" disabled={!editable} checked={docs === 'ALL'} onChange={(e) => setDocs(e.target.checked ? 'ALL' : [])} /> All categories
                      </label>
                      {docs !== 'ALL' && (
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                          {DOC_CATEGORIES.map((c) => (
                            <label key={c} className="flex items-center gap-1.5 text-sm">
                              <input
                                type="checkbox"
                                disabled={!editable}
                                checked={docs.includes(c)}
                                onChange={(e) => setDocs(e.target.checked ? [...docs, c] : docs.filter((x) => x !== c))}
                              />
                              {DOC_CATEGORY_LABELS[c]}
                            </label>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="td font-medium">Lead assignment</td>
                    <td className="td">
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" disabled={!editable} checked={receives} onChange={(e) => setReceives(e.target.checked)} /> Users with this role are eligible for automatic lead assignment
                      </label>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
              Scopes: <b>Own</b> = records the user owns · <b>Assigned</b> = records assigned to them · <b>Linked</b> = records linked to their assigned work · <b>Team</b> = their team · <b>All</b> = organization-wide. Changes are audited.
            </p>
          </Card>
        )}
      </div>
      <NewRoleModal
        open={creating}
        onClose={() => setCreating(false)}
        roles={data.items}
        onCreated={async (id) => {
          setCreating(false);
          await reload();
          setSel(id);
        }}
      />
    </div>
  );
}

function normalize(p: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(p)
      .filter(([, v]) => v !== 'none')
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

function NewRoleModal({ open, onClose, roles, onCreated }: { open: boolean; onClose: () => void; roles: any[]; onCreated: (id: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) (setName(''), setDescription(''), setCopyFrom(roles.find((r) => r.key === 'SALES')?.id ?? ''));
  }, [open, roles]);
  const submit = async () => {
    setBusy(true);
    try {
      const src = roles.find((r) => r.id === copyFrom);
      const r = await post('/roles', { name, description, permissions: src?.permissions ?? {}, documentCategories: src?.documentCategories ?? [], receivesLeads: src?.receivesLeads ?? false });
      toast.success(`Role "${r.name}" created`);
      onCreated(r.id);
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
      title="New role"
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={name.trim().length < 2} onClick={submit}>
            Create role
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Role name">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Telecaller" />
        </Field>
        <Field label="Description">
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Start from permissions of" hint="You can fine-tune the matrix after creating">
          <select className="input" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
            <option value="">No permissions (deny all)</option>
            {roles
              .filter((r) => r.key !== 'ADMIN')
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
          </select>
        </Field>
      </div>
    </Modal>
  );
}

// ======================================================================
// Audit log
// ======================================================================

const ENTITY_TYPES = ['Lead', 'Quotation', 'Order', 'Invoice', 'Payment', 'Document', 'User', 'Role', 'Settings', 'Survey', 'Integration', 'Session'];

export function AuditPage() {
  const dir = useDirectory().data;
  const [f, setF] = useState({ entityType: '', action: '', outcome: '', actorId: '' });
  const [page, setPage] = useState(1);
  const qsStr = useMemo(() => {
    const p = new URLSearchParams({ page: String(page) });
    for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
    return p.toString();
  }, [f, page]);
  const { data, error, loading, reload } = useApi<any>(`/audit-logs?${qsStr}`);
  const [open, setOpen] = useState<any>(null);
  const set = (k: keyof typeof f, v: string) => (setF({ ...f, [k]: v }), setPage(1));
  return (
    <div>
      <PageHeader title="Audit log" subtitle="Append-only record of sensitive changes and denied access attempts. Contact details are not written to logs." />
      <Card padded={false}>
        <div className="flex flex-wrap gap-2 border-b border-slate-100 p-3">
          <input className="input w-48" placeholder="Action contains…" value={f.action} onChange={(e) => set('action', e.target.value)} aria-label="Action" />
          <select className="input w-auto" value={f.entityType} onChange={(e) => set('entityType', e.target.value)} aria-label="Entity">
            <option value="">All entities</option>
            {ENTITY_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <select className="input w-auto" value={f.outcome} onChange={(e) => set('outcome', e.target.value)} aria-label="Outcome">
            <option value="">All outcomes</option>
            <option value="SUCCESS">Success</option>
            <option value="DENIED">Denied</option>
          </select>
          <select className="input w-auto" value={f.actorId} onChange={(e) => set('actorId', e.target.value)} aria-label="Actor">
            <option value="">All users</option>
            {dir?.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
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
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-slate-50">
                  <tr>
                    {['When', 'Actor', 'Action', 'Entity', 'Outcome', 'Note', ''].map((h) => (
                      <th key={h} className="th">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((r: any) => (
                    <tr key={r.id} className={r.outcome === 'DENIED' ? 'bg-red-50/40' : ''}>
                      <td className="td whitespace-nowrap text-slate-500">{fmtDateTime(r.at)}</td>
                      <td className="td">{r.actorName}</td>
                      <td className="td font-mono text-xs">{r.action}</td>
                      <td className="td text-xs text-slate-600">
                        {r.entityType}
                        {r.entityId && <span className="block font-mono text-[10px] text-slate-400">{r.entityId.slice(0, 8)}</span>}
                      </td>
                      <td className="td">
                        <StatusBadge status={r.outcome} />
                      </td>
                      <td className="td max-w-xs truncate text-xs text-slate-600" title={r.note}>
                        {r.note}
                      </td>
                      <td className="td">
                        {(r.before != null || r.after != null) && (
                          <Button size="sm" variant="ghost" onClick={() => setOpen(r)}>
                            Diff
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!data.items.length && <Empty title="No audit entries match" />}
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </Card>
      <Modal open={!!open} onClose={() => setOpen(null)} title={open?.action ?? ''} size="xl">
        {open && (
          <div className="space-y-2 text-xs">
            <p className="text-slate-500">
              {fmtDateTime(open.at)} · {open.actorName} · request <code>{open.requestId ?? '—'}</code>
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <p className="mb-1 font-medium">Before</p>
                <pre className="max-h-96 overflow-auto rounded-lg bg-slate-100 p-3">{JSON.stringify(open.before, null, 2) ?? 'null'}</pre>
              </div>
              <div>
                <p className="mb-1 font-medium">After</p>
                <pre className="max-h-96 overflow-auto rounded-lg bg-slate-100 p-3">{JSON.stringify(open.after, null, 2) ?? 'null'}</pre>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ======================================================================
// Settings
// ======================================================================

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pct = (bps: number) => String(bps / 100);
const bps = (v: string) => Math.round(Number(v) * 100);

export function SettingsPage() {
  const { can, me } = useAuth();
  const toast = useToast();
  const { busy, run } = useAction();
  const { data, error, loading, reload } = useApi<any>('/settings');
  const [company, setCompany] = useState<any>(null);
  const [s, setS] = useState<any>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const editable = can('settings', 'update');
  const dir = useDirectory().data;

  useEffect(() => {
    if (data) {
      setCompany({ ...data.company });
      setS(JSON.parse(JSON.stringify(data.settings)));
    }
  }, [data]);

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if ((loading && !data) || !s || !company) return <Loading />;

  const up = (section: string, k: string, v: unknown) => setS({ ...s, [section]: { ...s[section], [k]: v } });
  const save = (section: string | 'company') =>
    run(
      section,
      async () => {
        const body = section === 'company' ? { company } : { settings: { [section]: s[section] } };
        await patch('/settings', body);
        await reload();
      },
      'Settings saved and audited',
    );
  const SaveBtn = ({ section }: { section: string }) =>
    editable ? (
      <Button size="sm" variant="primary" icon={<Save className="size-3.5" />} loading={busy === section} onClick={() => save(section)}>
        Save
      </Button>
    ) : null;

  return (
    <div>
      <PageHeader
        title="Settings"
        subtitle="Business rules used by assignment, SLA timers, quotations, invoices and documents. All values are illustrative for the POC."
        actions={
          <>
            {can('leads', 'assign') && (
              <Button
                icon={<Zap className="size-4" />}
                loading={busy === 'jobs'}
                onClick={() =>
                  run('jobs', () => post('/system/run-jobs'), (r: any) => `Automation checks ran: ${Object.entries(r).filter(([, v]) => typeof v === 'number' && v > 0).map(([k, v]) => `${k} ${v}`).join(', ') || 'nothing due'}`)
                }
              >
                Run automation checks
              </Button>
            )}
            {me?.user.roleKey === 'ADMIN' && (
              <Button variant="danger" icon={<RotateCcw className="size-4" />} onClick={() => setConfirmReset(true)}>
                Reset demo data
              </Button>
            )}
          </>
        }
      />
      {!editable && <p className="mb-4 rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-800">Read-only — your role cannot change settings.</p>}
      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="Company (sample)" actions={editable && <Button size="sm" variant="primary" icon={<Save className="size-3.5" />} loading={busy === 'company'} onClick={() => save('company')}>Save</Button>}>
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              ['name', 'Display name'],
              ['legalName', 'Legal name'],
              ['phone', 'Phone'],
              ['email', 'Email'],
              ['gstin', 'GSTIN (sample)'],
            ].map(([k, l]) => (
              <Field key={k} label={l}>
                <input className="input" disabled={!editable} value={company[k] ?? ''} onChange={(e) => setCompany({ ...company, [k]: e.target.value })} />
              </Field>
            ))}
            <Field label="Address" className="sm:col-span-2">
              <input className="input" disabled={!editable} value={company.address ?? ''} onChange={(e) => setCompany({ ...company, address: e.target.value })} />
            </Field>
          </div>
        </Card>

        <Card title="Lead assignment" actions={<SaveBtn section="assignment" />}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" disabled={!editable} checked={s.assignment.enabled} onChange={(e) => up('assignment', 'enabled', e.target.checked)} /> Automatic assignment enabled
            </label>
            <Field label="Strategy">
              <select className="input" disabled={!editable} value={s.assignment.strategy} onChange={(e) => up('assignment', 'strategy', e.target.value)}>
                <option value="ROUND_ROBIN">Round robin (by employee code)</option>
                <option value="LEAST_OPEN">Least open leads</option>
              </select>
            </Field>
            <Field label="Default capacity (open leads)" hint="Overridden by an employee's own capacity">
              <input className="input" type="number" min={1} disabled={!editable} value={s.assignment.defaultCapacity} onChange={(e) => up('assignment', 'defaultCapacity', Number(e.target.value))} />
            </Field>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" disabled={!editable} checked={s.assignment.territoryEnabled} onChange={(e) => up('assignment', 'territoryEnabled', e.target.checked)} /> Prefer employees in the lead's branch (by city)
            </label>
          </div>
        </Card>

        <Card title="First-contact SLA" subtitle="Business hours in Asia/Kolkata; the timer pauses outside them" actions={<SaveBtn section="sla" />}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="SLA (business minutes)">
              <input className="input" type="number" min={5} disabled={!editable} value={s.sla.firstContactMinutes} onChange={(e) => up('sla', 'firstContactMinutes', Number(e.target.value))} />
            </Field>
            <Field label="Day starts (hour)">
              <input className="input" type="number" min={0} max={23} disabled={!editable} value={s.sla.businessStartHour} onChange={(e) => up('sla', 'businessStartHour', Number(e.target.value))} />
            </Field>
            <Field label="Day ends (hour)">
              <input className="input" type="number" min={1} max={24} disabled={!editable} value={s.sla.businessEndHour} onChange={(e) => up('sla', 'businessEndHour', Number(e.target.value))} />
            </Field>
          </div>
          <div className="mt-3">
            <span className="label">Working days</span>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d, i) => {
                const on = s.sla.workDays.includes(i);
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={!editable}
                    onClick={() => up('sla', 'workDays', on ? s.sla.workDays.filter((x: number) => x !== i) : [...s.sla.workDays, i].sort())}
                    className={cx('rounded-md px-2.5 py-1 text-xs font-medium ring-1 ring-inset', on ? 'bg-ink text-white ring-ink' : 'bg-white text-slate-600 ring-slate-300')}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="mt-3">
            <span className="label">Escalate breaches to</span>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {dir?.users
                .filter((u) => ['ADMIN', 'MANAGER'].includes(u.roleKey))
                .map((u) => (
                  <label key={u.id} className="flex items-center gap-1.5 text-sm">
                    <input
                      type="checkbox"
                      disabled={!editable}
                      checked={s.sla.escalationUserIds.includes(u.id)}
                      onChange={(e) => up('sla', 'escalationUserIds', e.target.checked ? [...s.sla.escalationUserIds, u.id] : s.sla.escalationUserIds.filter((x: string) => x !== u.id))}
                    />
                    {u.name}
                  </label>
                ))}
            </div>
          </div>
        </Card>

        <Card title="Quotations" actions={<SaveBtn section="quotation" />}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Discount approval above (%)" hint="Higher discounts need manager approval">
              <input className="input" type="number" step="0.5" min={0} max={100} disabled={!editable} value={pct(s.quotation.discountApprovalThresholdBps)} onChange={(e) => up('quotation', 'discountApprovalThresholdBps', bps(e.target.value))} />
            </Field>
            <Field label="Default tax (%)" hint="Illustrative, not tax advice">
              <input className="input" type="number" step="0.5" min={0} max={50} disabled={!editable} value={pct(s.quotation.defaultTaxBps)} onChange={(e) => up('quotation', 'defaultTaxBps', bps(e.target.value))} />
            </Field>
            <Field label="Validity (days)">
              <input className="input" type="number" min={1} disabled={!editable} value={s.quotation.validityDays} onChange={(e) => up('quotation', 'validityDays', Number(e.target.value))} />
            </Field>
            <Field label="Default terms" className="sm:col-span-3">
              <textarea className="input min-h-28 font-mono text-xs" disabled={!editable} value={s.quotation.defaultTerms} onChange={(e) => up('quotation', 'defaultTerms', e.target.value)} />
            </Field>
          </div>
        </Card>

        <Card title="Invoices & warranty" actions={editable && <Button size="sm" variant="primary" icon={<Save className="size-3.5" />} loading={busy === 'invoice'} onClick={() => run('invoice', async () => (await patch('/settings', { settings: { invoice: s.invoice, warrantyYears: Number(s.warrantyYears) } }), await reload()), 'Settings saved and audited')}>Save</Button>}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Invoice prefix">
              <input className="input" disabled={!editable} value={s.invoice.prefix} onChange={(e) => up('invoice', 'prefix', e.target.value)} />
            </Field>
            <Field label="Payment terms (days)">
              <input className="input" type="number" min={0} disabled={!editable} value={s.invoice.paymentTermsDays} onChange={(e) => up('invoice', 'paymentTermsDays', Number(e.target.value))} />
            </Field>
            <Field label="Warranty (years)">
              <input className="input" type="number" min={0} disabled={!editable} value={s.warrantyYears} onChange={(e) => setS({ ...s, warrantyYears: Number(e.target.value) })} />
            </Field>
            <label className="flex items-center gap-2 text-sm sm:col-span-3">
              <input type="checkbox" disabled={!editable} checked={s.invoice.autoIssueOnConversion} onChange={(e) => up('invoice', 'autoIssueOnConversion', e.target.checked)} /> Issue the invoice automatically when a quotation converts (otherwise Finance issues the draft)
            </label>
          </div>
        </Card>

        <Card title="Documents" actions={<SaveBtn section="documents" />}>
          <Field label="Max file size (MB)" className="max-w-40">
            <input className="input" type="number" min={1} max={25} disabled={!editable} value={s.documents.maxSizeMb} onChange={(e) => up('documents', 'maxSizeMb', Number(e.target.value))} />
          </Field>
          {(['requiredForOrder', 'requiredForClosure'] as const).map((k) => (
            <div key={k} className="mt-3">
              <span className="label">{k === 'requiredForOrder' ? 'Approved before an order can be created' : 'Approved before an order can close'}</span>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {DOC_CATEGORIES.map((c) => (
                  <label key={c} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" disabled={!editable} checked={s.documents[k].includes(c)} onChange={(e) => up('documents', k, e.target.checked ? [...s.documents[k], c] : s.documents[k].filter((x: string) => x !== c))} />
                    {DOC_CATEGORY_LABELS[c]}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </Card>

        <Card
          title="Pricing catalogue (sample)"
          subtitle="Used by the quotation builder and packages. Changing a price never alters sent quotations — they keep their snapshot."
          className="xl:col-span-2"
          padded={false}
          actions={
            editable && (
              <>
                <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setS({ ...s, pricing: [...s.pricing, { id: `p-${Date.now().toString(36)}`, kind: 'OPTIONAL', description: '', unitPricePaise: 0 }] })}>
                  Add item
                </Button>
                <Button size="sm" variant="primary" icon={<Save className="size-3.5" />} loading={busy === 'pricing'} onClick={() => save('pricing')}>
                  Save
                </Button>
              </>
            )
          }
        >
          <table className="w-full">
            <thead className="bg-slate-50">
              <tr>
                <th className="th w-40">Kind</th>
                <th className="th">Description</th>
                <th className="th w-44">Unit price (₹)</th>
                <th className="th w-28">Display</th>
                <th className="th w-12" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {s.pricing.map((p: any, i: number) => {
                const set = (k: string, v: unknown) => setS({ ...s, pricing: s.pricing.map((x: any, j: number) => (j === i ? { ...x, [k]: v } : x)) });
                const used = s.packages.some((pk: any) => pk.items.some((it: any) => it.catalogId === p.id));
                return (
                  <tr key={p.id}>
                    <td className="td">
                      <select className="input h-8 py-0 text-xs" disabled={!editable} value={p.kind} onChange={(e) => set('kind', e.target.value)}>
                        {QUOTE_ITEM_KINDS.map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                    </td>
                    <td className="td">
                      <input className="input h-8 text-sm" disabled={!editable} value={p.description} onChange={(e) => set('description', e.target.value)} />
                    </td>
                    <td className="td">
                      <input className="input h-8 text-right text-sm tabular-nums" type="number" min={0} step="1" disabled={!editable} value={paiseToRupees(p.unitPricePaise)} onChange={(e) => set('unitPricePaise', rupeesToPaise(e.target.value || 0))} />
                    </td>
                    <td className="td text-xs text-slate-500 tabular-nums">{formatINR(p.unitPricePaise, { whole: true })}</td>
                    <td className="td">
                      {editable && (
                        <button
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                          disabled={used}
                          title={used ? 'Used by a package' : 'Remove'}
                          aria-label="Remove item"
                          onClick={() => setS({ ...s, pricing: s.pricing.filter((_: any, j: number) => j !== i) })}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
            Packages:{' '}
            {s.packages.map((pk: any) => (
              <Badge key={pk.id} className="mr-1.5">
                {pk.name}
              </Badge>
            ))}
          </div>
        </Card>
      </div>

      <Modal
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title="Reset demo data?"
        size="sm"
        footer={
          <>
            <Button onClick={() => setConfirmReset(false)}>Cancel</Button>
            <Button
              variant="danger"
              loading={busy === 'reset'}
              onClick={() =>
                run('reset', async () => {
                  await post('/system/reset-demo');
                  toast.success('Demo data reset to the seeded state');
                  setTimeout(() => window.location.assign('/'), 400);
                })
              }
            >
              Reset everything
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">All leads, quotations, orders, payments, uploads and audit entries created during the demo will be replaced with the original fictional sample data. You stay signed in.</p>
      </Modal>
    </div>
  );
}
