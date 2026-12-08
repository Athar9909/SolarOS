import { useState } from 'react';
import { Pencil, Plus, Search, UserMinus, UserPlus } from 'lucide-react';
import { ApiError, api, patch, post, useApi } from '../lib/api';
import { useAuth, useToast } from '../lib/app';
import { fmtDate, formatINR, formatINRCompact, paiseToRupees, rupeesToPaise } from '../lib/format';
import { Avatar, Badge, Button, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, ReasonModal, useAction } from '../components/ui';
import { useDirectory } from './Leads';

export function EmployeesPage() {
  const { can, scope } = useAuth();
  const [q, setQ] = useState('');
  const { data, error, loading, reload } = useApi<any>(`/employees${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  const [edit, setEdit] = useState<any | null>(null);
  const [deactivate, setDeactivate] = useState<any>(null);
  const { busy, run } = useAction();
  const canUpdate = can('users', 'update');
  const fullAdmin = scope('users', 'update') === 'all';

  return (
    <div>
      <PageHeader
        title="Employees"
        subtitle="Availability and capacity drive automatic lead allocation. Deactivating flags open leads for redistribution."
        actions={
          can('users', 'create') && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEdit({})}>
              Add employee
            </Button>
          )
        }
      />
      <Card padded={false}>
        <div className="border-b border-slate-100 p-3">
          <div className="relative max-w-sm">
            <Search className="absolute top-2.5 left-2.5 size-4 text-slate-400" />
            <input className="input pl-8" placeholder="Search name, email, code…" onKeyDown={(e) => e.key === 'Enter' && setQ((e.target as HTMLInputElement).value)} aria-label="Search employees" />
          </div>
        </div>
        <ErrorBox error={error} onRetry={reload} />
        {loading && !data && <Loading />}
        {data &&
          (data.items.length ? (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-slate-50">
                  <tr>
                    {['Employee', 'Role / team', 'Open leads', 'Accepting leads', 'This month', 'Overdue', 'Status', ''].map((h) => (
                      <th key={h} className="th">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((u: any) => {
                    const sales = u.roleKey === 'SALES';
                    return (
                      <tr key={u.id} className={u.active ? '' : 'opacity-60'}>
                        <td className="td">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={u.name} />
                            <div>
                              <p className="font-medium text-slate-900">{u.name}</p>
                              <p className="text-xs text-slate-500">
                                {u.employeeCode} · {u.email}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="td">
                          <p>{u.roleName}</p>
                          <p className="text-xs text-slate-500">
                            {u.teamName ?? '—'} · {u.branchName ?? '—'}
                          </p>
                        </td>
                        <td className="td">
                          {sales ? (
                            <div>
                              <span className="tabular-nums">
                                {u.openLeads} / {u.effectiveCapacity}
                              </span>
                              <div className="mt-1 h-1.5 w-20 rounded-full bg-slate-100">
                                <div className={`h-1.5 rounded-full ${u.openLeads >= u.effectiveCapacity ? 'bg-red-500' : 'bg-ink'}`} style={{ width: `${Math.min((u.openLeads / u.effectiveCapacity) * 100, 100)}%` }} />
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="td">
                          {sales ? (
                            <button
                              role="switch"
                              aria-checked={u.acceptingLeads}
                              aria-label={`${u.name} accepting leads`}
                              disabled={!canUpdate || !u.active || busy === u.id}
                              onClick={() => run(u.id, () => patch(`/employees/${u.id}`, { acceptingLeads: !u.acceptingLeads }), u.acceptingLeads ? `${u.name} paused from auto-assignment` : `${u.name} is accepting leads`).then(reload)}
                              className={`relative inline-flex h-5 w-9 items-center rounded-full transition disabled:opacity-50 ${u.acceptingLeads ? 'bg-ink' : 'bg-slate-300'}`}
                            >
                              <span className={`inline-block size-4 rounded-full bg-white shadow transition ${u.acceptingLeads ? 'translate-x-4.5' : 'translate-x-0.5'}`} />
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="td">
                          {sales ? (
                            <>
                              <p className="tabular-nums">
                                {u.monthWon} won · {formatINRCompact(u.monthBookedPaise)}
                              </p>
                              <p className="text-xs text-slate-500">Target {formatINRCompact(u.monthlyTargetPaise)}</p>
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className={`td tabular-nums ${u.overdueFollowUps ? 'font-medium text-amber-700' : ''}`}>{u.overdueFollowUps}</td>
                        <td className="td">{u.active ? <Badge tone="green">Active</Badge> : <Badge tone="slate">Inactive</Badge>}</td>
                        <td className="td text-right whitespace-nowrap">
                          {canUpdate && (
                            <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEdit(u)} aria-label={`Edit ${u.name}`} />
                          )}
                          {fullAdmin &&
                            (u.active ? (
                              <Button size="sm" variant="ghost" icon={<UserMinus className="size-3.5" />} onClick={() => setDeactivate(u)} aria-label={`Deactivate ${u.name}`} />
                            ) : (
                              <Button size="sm" variant="ghost" icon={<UserPlus className="size-3.5" />} onClick={() => run(u.id, () => patch(`/employees/${u.id}`, { active: true }), 'Reactivated').then(reload)} aria-label={`Reactivate ${u.name}`} />
                            ))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No employees found" />
          ))}
      </Card>
      {edit && <EmployeeModal employee={edit} onClose={() => setEdit(null)} onSaved={reload} />}
      <ReasonModal
        open={!!deactivate}
        title={`Deactivate ${deactivate?.name ?? ''}?`}
        label="Reason"
        confirmLabel="Deactivate"
        danger
        onClose={() => setDeactivate(null)}
        onConfirm={async () => {
          await run('deact', () => patch(`/employees/${deactivate.id}`, { active: false }), 'Employee deactivated — open leads flagged for redistribution');
          setDeactivate(null);
          void reload();
        }}
      >
        <p className="mb-3 text-sm text-slate-600">They lose access immediately and stop receiving leads. Their {deactivate?.openLeads ?? 0} open lead(s) will be flagged for manager redistribution.</p>
      </ReasonModal>
    </div>
  );
}

function EmployeeModal({ employee, onClose, onSaved }: { employee: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { scope } = useAuth();
  const { data: dir } = useDirectory();
  const isNew = !employee.id;
  const limited = scope('users', 'update') === 'team';
  const [f, setF] = useState({
    name: employee.name ?? '', email: employee.email ?? '', phone: employee.phone ?? '', employeeCode: employee.employeeCode ?? '', department: employee.department ?? 'Sales',
    roleId: employee.roleId ?? '', managerId: employee.managerId ?? '', teamId: employee.teamId ?? '', branchId: employee.branchId ?? '', territory: employee.territory ?? '',
    capacity: employee.capacity ? String(employee.capacity) : '', target: paiseToRupees(employee.monthlyTargetPaise ?? 0), joiningDate: employee.joiningDate ?? '', password: '', acceptingLeads: employee.acceptingLeads ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    setErrors({});
    const body: any = limited
      ? { capacity: f.capacity ? Number(f.capacity) : null, monthlyTargetPaise: rupeesToPaise(f.target || 0), territory: f.territory }
      : {
          name: f.name, email: f.email, phone: f.phone, employeeCode: f.employeeCode, department: f.department, roleId: f.roleId, managerId: f.managerId || null, teamId: f.teamId || null, branchId: f.branchId || null,
          territory: f.territory, capacity: f.capacity ? Number(f.capacity) : null, monthlyTargetPaise: rupeesToPaise(f.target || 0), joiningDate: f.joiningDate, acceptingLeads: f.acceptingLeads,
          ...(f.password ? { password: f.password } : {}),
        };
    if (!limited && !isNew && body.roleId === employee.roleId) delete body.roleId;
    try {
      if (isNew) await post('/employees', body);
      else await patch(`/employees/${employee.id}`, body);
      toast.success(isNew ? 'Employee created — they can sign in now' : 'Employee updated');
      onSaved();
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors) setErrors(e.fieldErrors);
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={isNew ? 'Add employee' : `Edit ${employee.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      {limited && <p className="mb-3 rounded-lg bg-slate-50 p-2 text-xs text-slate-500">As a manager you can change capacity, target and territory for your team. Role and login changes need an administrator.</p>}
      <fieldset className="grid gap-3 sm:grid-cols-3">
        <Field label="Full name" error={errors.name} className="sm:col-span-2">
          <input className="input" disabled={limited} value={f.name} onChange={up('name')} />
        </Field>
        <Field label="Employee code" error={errors.employeeCode}>
          <input className="input" disabled={limited} value={f.employeeCode} onChange={up('employeeCode')} />
        </Field>
        <Field label="Work email" error={errors.email}>
          <input className="input" disabled={limited} type="email" value={f.email} onChange={up('email')} />
        </Field>
        <Field label="Phone">
          <input className="input" disabled={limited} value={f.phone} onChange={up('phone')} />
        </Field>
        <Field label="Department">
          <input className="input" disabled={limited} value={f.department} onChange={up('department')} />
        </Field>
        <Field label="Role" error={errors.roleId}>
          <select className="input" disabled={limited} value={f.roleId} onChange={up('roleId')}>
            <option value="">Select…</option>
            {dir?.roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Reports to">
          <select className="input" disabled={limited} value={f.managerId} onChange={up('managerId')}>
            <option value="">—</option>
            {dir?.users.filter((u) => u.id !== employee.id).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Team">
          <select className="input" disabled={limited} value={f.teamId} onChange={up('teamId')}>
            <option value="">—</option>
            {dir?.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Branch">
          <select className="input" disabled={limited} value={f.branchId} onChange={up('branchId')}>
            <option value="">—</option>
            {dir?.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Territory">
          <input className="input" value={f.territory} onChange={up('territory')} />
        </Field>
        <Field label="Lead capacity" hint="Blank = company default (30)">
          <input className="input" type="number" min={1} value={f.capacity} onChange={up('capacity')} />
        </Field>
        <Field label="Monthly target (₹)" hint="Illustrative only">
          <input className="input" type="number" min={0} value={f.target} onChange={up('target')} />
        </Field>
        <Field label="Joining date">
          <input className="input" disabled={limited} type="date" value={f.joiningDate} onChange={up('joiningDate')} />
        </Field>
        {!limited && (
          <Field label={isNew ? 'Initial password' : 'Reset password'} error={errors.password} hint="Min 8 characters; stored as a bcrypt hash">
            <input className="input" type="password" autoComplete="new-password" value={f.password} onChange={up('password')} />
          </Field>
        )}
      </fieldset>
    </Modal>
  );
}

export function TeamsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any>('/teams');
  const { data: dir } = useDirectory();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', managerId: '', branchId: '', description: '' });
  return (
    <div>
      <PageHeader
        title="Teams"
        subtitle="Managers see and reallocate leads for everyone who reports to them."
        actions={
          can('users', 'create') && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
              New team
            </Button>
          )
        }
      />
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      <div className="grid gap-5 lg:grid-cols-2">
        {data?.items.map((t: any) => (
          <Card key={t.id} title={t.name} subtitle={`${t.description} · Manager: ${t.managerName ?? '—'} · ${t.branchName ?? ''}`} padded={false}>
            {t.members.length ? (
              <ul className="divide-y divide-slate-100">
                {t.members.map((m: any) => (
                  <li key={m.id} className="flex items-center justify-between gap-2 px-5 py-2.5">
                    <span className="flex items-center gap-2">
                      <Avatar name={m.name} size="sm" />
                      <span>
                        <span className="block text-sm font-medium">{m.name}</span>
                        <span className="block text-xs text-slate-500">
                          {m.roleName} · joined {fmtDate(m.joiningDate)}
                        </span>
                      </span>
                    </span>
                    <span className="text-right text-xs text-slate-500">
                      {m.roleKey === 'SALES' ? (
                        <>
                          {m.openLeads} open · {m.monthWon} won
                          <br />
                          {formatINR(m.monthBookedPaise, { whole: true })} this month
                        </>
                      ) : (
                        m.active ? 'Active' : 'Inactive'
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty title="No members yet" hint="Assign employees to this team from the Employees page." />
            )}
          </Card>
        ))}
      </div>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="New team"
        size="sm"
        footer={
          <Button
            variant="primary"
            onClick={async () => {
              try {
                await api('/teams', { method: 'POST', body: { ...f, managerId: f.managerId || null, branchId: f.branchId || null } });
                toast.success('Team created');
                setOpen(false);
                void reload();
              } catch (e) {
                toast.error(e);
              }
            }}
          >
            Create
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label="Name">
            <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Manager">
            <select className="input" value={f.managerId} onChange={(e) => setF({ ...f, managerId: e.target.value })}>
              <option value="">—</option>
              {dir?.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Branch">
            <select className="input" value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}>
              <option value="">—</option>
              {dir?.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Description">
            <input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
