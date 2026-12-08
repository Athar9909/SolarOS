import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, FileDown, PenLine, Plus, Send, Trash2, Wand2 } from 'lucide-react';
import { QUOTE_ITEM_KINDS } from '@solar/shared';
import { del, patch, post, useApi } from '../lib/api';
import { useAuth, useToast } from '../lib/app';
import { fmtDate, fmtDateTime, formatINR, istToday, rupeesToPaise } from '../lib/format';
import { Badge, Button, Card, ConfirmModal, DangerButton, Empty, ErrorBox, Field, KV, Loading, Modal, PageHeader, ReasonModal, RowActions, StatusBadge, Tabs, useAction, ViewButton } from '../components/ui';

type Tab = '' | 'DRAFT' | 'PENDING_APPROVAL' | 'SENT' | 'ACCEPTED';

export function QuotationsPage() {
  const [tab, setTab] = useState<Tab>('');
  const { data, error, loading, reload } = useApi<any>(`/quotations?pageSize=100${tab ? `&status=${tab}` : ''}`);
  const { can } = useAuth();
  const { run } = useAction();
  const [deleting, setDeleting] = useState<any>(null);
  const nav = useNavigate();
  return (
    <div>
      <PageHeader title="Quotations" subtitle="Prepare a quotation manually or with AI, then review and save it as a draft."
        actions={can('quotations', 'create') && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => nav('/quotations/new')}>Prepare quotation</Button>} />
      <Card padded={false}>
        <div className="px-3 pt-2">
          <Tabs<Tab>
            value={tab}
            onChange={setTab}
            tabs={[
              { key: '', label: 'All (latest versions)' },
              { key: 'DRAFT', label: 'Drafts' },
              { key: 'PENDING_APPROVAL', label: 'Awaiting approval', count: data?.pendingApproval },
              { key: 'SENT', label: 'Sent' },
              { key: 'ACCEPTED', label: 'Accepted' },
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
                  {['Quotation', 'Customer', 'Owner', 'Capacity', 'Discount', 'Total', 'Valid until', 'Status'].map((h) => (
                    <th key={h} className="th">
                      {h}
                    </th>
                  ))}
                  <th className="th text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((q: any) => (
                  <tr key={q.id} className="hover:bg-slate-50/70">
                    <td className="td">
                      <Link to={`/quotations/${q.id}`} className="font-medium row-link">
                        {q.quoteNo}
                      </Link>{' '}
                      <span className="text-xs text-slate-400">v{q.version}</span>
                    </td>
                    <td className="td">
                      <Link to={`/leads/${q.leadId}`} className="row-link">
                        {q.customerName}
                      </Link>
                      <p className="text-xs text-slate-500">{q.leadNo}</p>
                    </td>
                    <td className="td">{q.ownerName}</td>
                    <td className="td">{q.capacityKw} kW</td>
                    <td className="td">{q.discountBps ? `${q.discountBps / 100}%` : '—'}</td>
                    <td className="td font-medium tabular-nums">{formatINR(q.totalPaise)}</td>
                    <td className={`td ${q.expired && !['ACCEPTED', 'REJECTED'].includes(q.status) ? 'text-red-700' : ''}`}>{fmtDate(q.validUntil)}</td>
                    <td className="td">
                      <StatusBadge status={q.status} />
                    </td>
                    <td className="td">
                      <RowActions>
                        <ViewButton to={`/quotations/${q.id}`} />
                        {q.status === 'DRAFT' && can('quotations', 'create') && <DangerButton kind="delete" onClick={() => setDeleting(q)} />}
                      </RowActions>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty title="No quotations" hint="Choose Prepare quotation to create one manually or with AI for a qualified lead." />
          ))}
      </Card>
      <ConfirmModal
        open={!!deleting}
        title="Delete draft quotation?"
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          await run('del', () => del(`/quotations/${deleting.id}`), `${deleting.quoteNo} v${deleting.version} deleted`);
          setDeleting(null);
          reload();
        }}
      >
        <p>
          <b className="text-ink">
            {deleting?.quoteNo} v{deleting?.version}
          </b>{' '}
          for {deleting?.customerName} will be removed. Only drafts can be deleted; sent quotations stay on record.
        </p>
      </ConfirmModal>
    </div>
  );
}

type Line = { kind: string; description: string; quantity: string; unitPrice: string };
type PreparationMode = 'manual' | 'ai';
type AiProposal = { capacityKw: number; items: { kind: string; description: string; quantity: number; unitPricePaise: number }[]; discountBps: number; taxBps: number; notes: string; summary: string; assumptions: string[]; totals: any };

function PreparationMethod({ value, onChange }: { value: PreparationMode; onChange: (mode: PreparationMode) => void }) {
  return <div className="grid gap-3 sm:grid-cols-2" role="group" aria-label="Preparation method">
    {([
      { mode: 'manual' as const, title: 'Create manually', text: 'Choose a package or add your own items, quantities and prices.', icon: <PenLine className="size-5" /> },
      { mode: 'ai' as const, title: 'Use AI', text: 'Describe the requirement. Review an editable suggestion from your price list.', icon: <Wand2 className="size-5" /> },
    ]).map((choice) => <button key={choice.mode} type="button" aria-pressed={value === choice.mode} onClick={() => onChange(choice.mode)}
      className={`flex gap-3 rounded-2xl border p-4 text-left ${value === choice.mode ? 'border-ink bg-white' : 'border-line bg-white/60 hover:bg-white/90'}`}>
      <span className="mt-0.5 shrink-0">{choice.icon}</span><span><span className="block text-sm font-semibold text-ink">{choice.title}</span><span className="mt-1 block text-xs leading-relaxed text-ink-muted">{choice.text}</span></span>
    </button>)}
  </div>;
}

function QuotePreparationChooser() {
  const nav = useNavigate();
  const { can } = useAuth();
  const [mode, setMode] = useState<PreparationMode>('manual');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const leads = useApi<{ total: number; items: { id: string; leadNo: string; fullName: string; city: string; capacityKw: number | null }[] }>(can('quotations', 'create') ? `/quotations/eligible-leads?q=${encodeURIComponent(query)}` : null);
  if (!can('quotations', 'create')) return <ErrorBox error={{ status: 403, message: 'Your role cannot prepare quotations.' }} />;
  return <div className="mx-auto max-w-3xl space-y-5">
    <PageHeader title="Prepare quotation" subtitle="Choose a qualified customer, then prepare the quotation manually or with AI." />
    <Card title="Customer">
      <form className="mb-4 flex gap-2" onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); setSelected(''); }}>
        <input className="input" aria-label="Search customers" placeholder="Search name, lead number or city" value={search} maxLength={120} onChange={(event) => setSearch(event.target.value)} />
        <Button type="submit">Search</Button>
      </form>
      <ErrorBox error={leads.error} onRetry={leads.reload} />
      {leads.loading && !leads.data && <Loading />}
      {leads.data && <Field label="Customer / qualified lead"><select className="input" aria-label="Customer / qualified lead" value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="">Select a customer</option>
        {leads.data.items.map((lead) => <option key={lead.id} value={lead.id}>{lead.fullName} · {lead.leadNo} · {lead.city}{lead.capacityKw ? ` · ${lead.capacityKw} kW` : ''}</option>)}
      </select></Field>}
      {leads.data && !leads.data.items.length && <Empty title="No eligible customers found" hint="Try another search, or qualify a lead before preparing its quotation." />}
      {leads.data && leads.data.total > 100 && <p className="mt-2 text-xs text-ink-muted">Showing the first 100 customers. Search to find another customer.</p>}
    </Card>
    <Card title="How would you like to prepare it?"><PreparationMethod value={mode} onChange={setMode} /></Card>
    <div className="flex justify-end"><Button variant="primary" disabled={!selected || leads.loading || !leads.data?.items.some((lead) => lead.id === selected)} onClick={() => nav(`/quotations/new?leadId=${encodeURIComponent(selected)}&mode=${mode}`)}>
      {mode === 'ai' ? 'Continue with AI' : 'Continue manually'}
    </Button></div>
  </div>;
}

export function QuoteBuilderPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const leadId = params.get('leadId');
  if (!id && !leadId) return <QuotePreparationChooser />;
  return <QuoteEditor key={id ?? leadId!} />;
}

function QuoteEditor() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const catalog = useApi<any>('/quotations/catalog');
  const existing = useApi<any>(id ? `/quotations/${id}` : null);
  const leadId = existing.data?.leadId ?? params.get('leadId');
  const lead = useApi<any>(leadId ? `/leads/${leadId}` : null);
  const [lines, setLines] = useState<Line[]>([]);
  const [f, setF] = useState({ capacityKw: '3', address: '', discountPct: '0', taxPct: '12.5', validUntil: '', estInstallDate: '', notes: '', terms: '' });
  const [totals, setTotals] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [init, setInit] = useState(false);
  const [mode, setMode] = useState<PreparationMode>(params.get('mode') === 'ai' ? 'ai' : 'manual');
  const [instructions, setInstructions] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<Error | null>(null);
  const [proposal, setProposal] = useState<AiProposal | null>(null);
  const [aiApplied, setAiApplied] = useState(false);

  useEffect(() => {
    if (init || !catalog.data) return;
    if (id && !existing.data) return;
    if (!id && !lead.data) return;
    const d = catalog.data.defaults;
    if (existing.data) {
      const q = existing.data;
      setLines(q.items.map((i: any) => ({ kind: i.kind, description: i.description, quantity: String(i.quantity), unitPrice: String(i.unitPricePaise / 100) })));
      setF({ capacityKw: String(q.capacityKw), address: q.address, discountPct: String(q.discountBps / 100), taxPct: String(q.taxBps / 100), validUntil: q.validUntil, estInstallDate: q.estInstallDate ?? '', notes: q.notes, terms: q.terms });
    } else {
      const kw = lead.data.lead.requirementKw ?? 3;
      const pkg = catalog.data.packages.reduce((b: any, p: any) => (!b || Math.abs(p.capacityKw - kw) < Math.abs(b.capacityKw - kw) ? p : b), null);
      if (pkg) applyPackage(pkg.id);
      setF((x) => ({ ...x, capacityKw: String(pkg?.capacityKw ?? kw), address: lead.data.lead.address, taxPct: String(d.defaultTaxBps / 100), validUntil: istToday(d.validityDays), estInstallDate: '', terms: d.defaultTerms }));
    }
    setInit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog.data, existing.data, lead.data, init, id]);

  const applyPackage = (pkgId: string) => {
    const pkg = catalog.data?.packages.find((p: any) => p.id === pkgId);
    if (!pkg) return;
    setLines(
      pkg.items.map((it: any) => {
        const c = catalog.data.pricing.find((p: any) => p.id === it.catalogId);
        return { kind: c.kind, description: c.description, quantity: String(it.quantity), unitPrice: String(c.unitPricePaise / 100) };
      }),
    );
    setF((x) => ({ ...x, capacityKw: String(pkg.capacityKw) }));
  };

  const payload = useMemo(
    () => ({
      items: lines.filter((l) => l.description && Number(l.quantity) > 0).map((l) => ({ kind: l.kind, description: l.description, quantity: Number(l.quantity), unitPricePaise: rupeesToPaise(l.unitPrice || 0) })),
      discountBps: Math.round(Number(f.discountPct || 0) * 100),
      taxBps: Math.round(Number(f.taxPct || 0) * 100),
    }),
    [lines, f.discountPct, f.taxPct],
  );
  useEffect(() => {
    if (!payload.items.length) return setTotals(null);
    const t = setTimeout(() => {
      post('/quotations/calculate', payload).then(setTotals).catch(() => setTotals(null));
    }, 250);
    return () => clearTimeout(t);
  }, [payload]);

  const save = async () => {
    setBusy(true);
    try {
      const body = { ...payload, capacityKw: Number(f.capacityKw), address: f.address, validUntil: f.validUntil || undefined, estInstallDate: f.estInstallDate || null, notes: f.notes, terms: f.terms };
      const q = id ? await patch(`/quotations/${id}`, body) : await post('/quotations', { ...body, leadId });
      toast.success(id ? 'Draft updated' : `Quotation ${q.quoteNo} drafted`);
      nav(`/quotations/${q.id}`);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const generate = async () => {
    setAiBusy(true);
    setAiError(null);
    setProposal(null);
    try { setProposal(await post<AiProposal>('/quotations/ai-draft', { leadId, instructions })); }
    catch (error) { setAiError(error instanceof Error ? error : new Error('Could not generate a draft. Please retry.')); }
    finally { setAiBusy(false); }
  };

  const applySuggestion = () => {
    if (!proposal) return;
    setLines(proposal.items.map((item) => ({ kind: item.kind, description: item.description, quantity: String(item.quantity), unitPrice: String(item.unitPricePaise / 100) })));
    setF((current) => ({ ...current, capacityKw: String(proposal.capacityKw), discountPct: String(proposal.discountBps / 100), taxPct: String(proposal.taxBps / 100), notes: proposal.notes }));
    setAiApplied(true);
    setProposal(null);
    toast.success('AI suggestion applied. Review the quotation before saving.');
  };

  if (!can('quotations', 'create')) return <ErrorBox error={{ status: 403, message: 'Your role cannot prepare quotations.' }} />;
  if (catalog.error || existing.error || lead.error) return <ErrorBox error={catalog.error ?? existing.error ?? lead.error} />;
  if (!init) return <Loading />;
  const upLine = (i: number, k: keyof Line, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));

  return (
    <div>
      <button onClick={() => nav(-1)} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="size-4" /> Back
      </button>
      <PageHeader
        title={id ? `Edit ${existing.data.quoteNo} v${existing.data.version}` : 'Prepare quotation'}
        subtitle={`For ${lead.data?.lead.fullName ?? existing.data?.customerName} · review items and prices before saving a draft`}
        actions={
          <Button variant="primary" loading={busy} onClick={save} disabled={!payload.items.length || aiBusy || (!id && mode === 'ai' && !aiApplied)}>
            Save draft
          </Button>
        }
      />
      <div className="mb-5 space-y-4">
        <PreparationMethod value={mode} onChange={setMode} />
        {mode === 'ai' && <Card title="Prepare with AI" subtitle="Describe the system size and inclusions. AI will suggest items from your configured price list; you stay in control of the draft.">
          <Field label="What should this quotation include?"><textarea className="input min-h-24" aria-label="Quotation requirements for AI" maxLength={2000} value={instructions} onChange={(event) => setInstructions(event.target.value)} placeholder="For example: a 5 kW rooftop system with installation, net-metering support and remote monitoring. No discount." /></Field>
          {!catalog.data.aiAvailable && <p className="mt-3 text-sm text-ink-muted">AI drafting is not connected yet. Choose Create manually to continue.</p>}
          <ErrorBox error={aiError} />
          <div className="mt-3 flex flex-wrap items-center gap-3"><Button icon={<Wand2 className="size-4" />} loading={aiBusy} disabled={!catalog.data.aiAvailable || instructions.trim().length < 5 || busy} onClick={generate}>{proposal || aiApplied ? 'Generate another suggestion' : 'Generate suggestion'}</Button><span className="text-xs text-ink-muted">Nothing is saved or sent when you generate.</span></div>
          {proposal && <div className="mt-5 space-y-3 rounded-xl border border-line bg-white/80 p-4" aria-live="polite">
            <h3 className="font-semibold text-ink">Review AI suggestion</h3><p className="text-sm text-ink-muted">{proposal.summary}</p>
            <ul className="space-y-2 text-sm">{proposal.items.map((item, index) => <li key={index} className="flex justify-between gap-3"><span>{item.quantity} × {item.description}</span><span className="shrink-0 tabular-nums">{formatINR(Math.round(item.quantity * item.unitPricePaise))}</span></li>)}</ul>
            {!!proposal.assumptions.length && <div><p className="text-xs font-medium text-ink-muted">Check these assumptions</p><ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink-muted">{proposal.assumptions.map((assumption, index) => <li key={index}>{assumption}</li>)}</ul></div>}
            <TotalsTable q={proposal.totals} discountBps={proposal.discountBps} taxBps={proposal.taxBps} />
            {proposal.totals.requiresApproval && <p className="text-sm text-amber-900">This discount requires manager approval before sending.</p>}
            <Button variant="primary" onClick={applySuggestion}>Use suggestion in quotation</Button>
          </div>}
        </Card>}
        {mode === 'ai' && aiApplied && <p className="text-sm text-ink-muted">AI suggestion applied below. You can edit every line before saving.</p>}
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card
            title="Line items"
            actions={
              <select className="input h-8 w-56 py-0 text-xs" value="" onChange={(e) => e.target.value && applyPackage(e.target.value)} aria-label="Load package">
                <option value="">Load a package…</option>
                {catalog.data.packages.map((p: any) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            }
            padded={false}
          >
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="th w-32">Type</th>
                    <th className="th">Description</th>
                    <th className="th w-20">Qty</th>
                    <th className="th w-32">Unit price ₹</th>
                    <th className="th w-32 text-right">Amount</th>
                    <th className="th w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lines.map((l, i) => (
                    <tr key={i}>
                      <td className="px-2 py-1.5">
                        <select className="input py-1.5" value={l.kind} onChange={(e) => upLine(i, 'kind', e.target.value)} aria-label="Item type">
                          {QUOTE_ITEM_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {k.toLowerCase()}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        <input className="input py-1.5" value={l.description} onChange={(e) => upLine(i, 'description', e.target.value)} aria-label="Description" />
                      </td>
                      <td className="px-2 py-1.5">
                        <input className="input py-1.5" type="number" min={0} value={l.quantity} onChange={(e) => upLine(i, 'quantity', e.target.value)} aria-label="Quantity" />
                      </td>
                      <td className="px-2 py-1.5">
                        <input className="input py-1.5" type="number" min={0} value={l.unitPrice} onChange={(e) => upLine(i, 'unitPrice', e.target.value)} aria-label="Unit price" />
                      </td>
                      <td className="px-4 py-1.5 text-right text-sm tabular-nums">{totals?.lines?.[i] !== undefined ? formatINR(totals.lines[i]) : '—'}</td>
                      <td className="px-2 py-1.5">
                        <button className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line">
                          <Trash2 className="size-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-slate-100 p-3">
              <select
                className="input h-8 w-72 py-0 text-xs"
                value=""
                aria-label="Add catalogue item"
                onChange={(e) => {
                  const c = catalog.data.pricing.find((p: any) => p.id === e.target.value);
                  if (c) setLines([...lines, { kind: c.kind, description: c.description, quantity: '1', unitPrice: String(c.unitPricePaise / 100) }]);
                }}
              >
                <option value="">+ Add from price list…</option>
                {catalog.data.pricing.map((p: any) => (
                  <option key={p.id} value={p.id}>
                    {p.description} — {formatINR(p.unitPricePaise, { whole: true })}
                  </option>
                ))}
              </select>
              <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setLines([...lines, { kind: 'OPTIONAL', description: '', quantity: '1', unitPrice: '0' }])}>
                Custom line
              </Button>
            </div>
          </Card>
          <Card title="Details">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="System capacity (kW)">
                <input className="input" type="number" step={0.5} value={f.capacityKw} onChange={(e) => setF({ ...f, capacityKw: e.target.value })} />
              </Field>
              <Field label="Site address">
                <input className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
              </Field>
              <Field label="Valid until">
                <input className="input" type="date" value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} />
              </Field>
              <Field label="Estimated installation date">
                <input className="input" type="date" value={f.estInstallDate} onChange={(e) => setF({ ...f, estInstallDate: e.target.value })} />
              </Field>
              <Field label="Notes" className="sm:col-span-2">
                <input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
              </Field>
              <Field label="Terms" className="sm:col-span-2">
                <textarea className="input min-h-28 text-xs" value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} />
              </Field>
            </div>
          </Card>
        </div>
        <div>
          <Card title="Totals" subtitle="Calculated by the server">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Discount %">
                <input className="input" type="number" min={0} max={100} step={0.5} value={f.discountPct} onChange={(e) => setF({ ...f, discountPct: e.target.value })} />
              </Field>
              <Field label="Tax % (illustrative)">
                <input className="input" type="number" min={0} max={50} step={0.5} value={f.taxPct} onChange={(e) => setF({ ...f, taxPct: e.target.value })} />
              </Field>
            </div>
            {totals && <TotalsTable q={totals} discountBps={payload.discountBps} taxBps={payload.taxBps} />}
            {totals?.requiresApproval && (
              <p className="mt-3 flex gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                <AlertTriangle className="size-4 shrink-0" /> Discount exceeds the {totals.thresholdBps / 100}% policy — a manager must approve before this quotation can be sent.
              </p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function TotalsTable({ q, discountBps, taxBps }: { q: any; discountBps: number; taxBps: number }) {
  return (
    <dl className="mt-4 space-y-1.5 text-sm">
      <div className="flex justify-between">
        <dt className="text-slate-500">Subtotal</dt>
        <dd className="tabular-nums">{formatINR(q.subtotalPaise)}</dd>
      </div>
      <div className="flex justify-between">
        <dt className="text-slate-500">Discount ({discountBps / 100}%)</dt>
        <dd className="tabular-nums">− {formatINR(q.discountPaise)}</dd>
      </div>
      <div className="flex justify-between">
        <dt className="text-slate-500">Taxable value</dt>
        <dd className="tabular-nums">{formatINR(q.taxablePaise)}</dd>
      </div>
      <div className="flex justify-between">
        <dt className="text-slate-500">Tax ({taxBps / 100}%)</dt>
        <dd className="tabular-nums">{formatINR(q.taxPaise)}</dd>
      </div>
      <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold text-ink">
        <dt>Total</dt>
        <dd className="tabular-nums">{formatINR(q.totalPaise)}</dd>
      </div>
    </dl>
  );
}

export function QuoteDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  const { data: q, error, loading, reload } = useApi<any>(`/quotations/${id}`);
  const { busy, run } = useAction();
  const [modal, setModal] = useState<null | 'accept' | 'reject' | 'decline'>(null);
  const [evidence, setEvidence] = useState('Customer signed the quotation (sample copy received)');

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !q) return <Loading />;
  if (!q) return null;
  const act = (action: string, body: any = {}, msg?: string) =>
    run(action, () => post(`/quotations/${q.id}/actions`, { action, ...body }), msg).then((r: any) => {
      if (r?.quotation && r.quotation.id !== q.id) nav(`/quotations/${r.quotation.id}`);
      else void reload();
      return r;
    });

  return (
    <div>
      <button onClick={() => nav(-1)} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="size-4" /> Back
      </button>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {q.quoteNo} <span className="text-base font-normal text-slate-400">v{q.version}</span> <StatusBadge status={q.status} />
            {q.supersededById && <Badge>Superseded</Badge>}
          </span>
        }
        subtitle={
          <>
            <Link className="link" to={`/leads/${q.lead.id}`}>
              {q.lead.fullName}
            </Link>{' '}
            · {q.capacityKw} kW · prepared by {q.createdByName} · {fmtDateTime(q.createdAt)}
          </>
        }
        actions={
          <>
            <a href={`/api/v1/quotations/${q.id}/pdf`} target="_blank" rel="noreferrer">
              <Button icon={<FileDown className="size-4" />}>PDF</Button>
            </a>
            {q.status === 'DRAFT' && can('quotations', 'create') && (
              <>
                <Button onClick={() => nav(`/quotations/${q.id}/edit`)}>Edit</Button>
                <Button variant="primary" loading={busy === 'submit'} onClick={() => act('submit', {}, q.requiresApproval ? 'Submitted for manager approval' : 'Quotation finalised')}>
                  {q.requiresApproval ? 'Submit for approval' : 'Finalise'}
                </Button>
              </>
            )}
            {q.status === 'PENDING_APPROVAL' && can('quotations', 'approve') && (
              <>
                <Button onClick={() => setModal('decline')}>Return to draft</Button>
                <Button variant="primary" loading={busy === 'approve'} onClick={() => act('approve', {}, 'Discount approved')}>
                  Approve discount
                </Button>
              </>
            )}
            {q.status === 'APPROVED' && can('quotations', 'send') && (
              <Button variant="primary" icon={<Send className="size-4" />} loading={busy === 'send'} onClick={() => act('send', {}, 'Marked as sent (simulated — no message was delivered)')}>
                Send to customer
              </Button>
            )}
            {q.status === 'SENT' && !q.supersededById && can('quotations', 'accept') && (
              <>
                <Button onClick={() => setModal('reject')}>Customer rejected</Button>
                <Button variant="primary" icon={<CheckCircle2 className="size-4" />} onClick={() => setModal('accept')}>
                  Customer accepted
                </Button>
              </>
            )}
            {['SENT', 'REJECTED', 'EXPIRED', 'APPROVED', 'PENDING_APPROVAL'].includes(q.status) && !q.supersededById && can('quotations', 'create') && (
              <Button loading={busy === 'revise'} onClick={() => act('revise', {}, 'New version drafted')}>
                Revise
              </Button>
            )}
          </>
        }
      />
      {q.orderId && (
        <div className="mb-5 flex items-center justify-between rounded-2xl bg-success-soft px-4 py-3 text-sm text-green-900">
          <span>Accepted {fmtDateTime(q.acceptedAt)} — customer, order and invoice draft were created in one transaction.</span>
          <Link to={`/orders/${q.orderId}`} className="font-medium underline">
            Open order →
          </Link>
        </div>
      )}
      {q.status === 'PENDING_APPROVAL' && (
        <div className="mb-5 flex gap-2 rounded-2xl bg-amber-100 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="size-4 shrink-0" /> Discount of {q.discountBps / 100}% exceeds the {q.thresholdBps / 100}% policy. This quotation cannot be issued until a manager approves it.
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Items" className="lg:col-span-2" padded={false}>
          <table className="w-full">
            <thead className="bg-slate-50">
              <tr>
                <th className="th">Description</th>
                <th className="th text-right">Qty</th>
                <th className="th text-right">Unit price</th>
                <th className="th text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {q.items.map((i: any) => (
                <tr key={i.id}>
                  <td className="td">
                    {i.description} <span className="text-xs text-slate-400">· {i.kind.toLowerCase()}</span>
                  </td>
                  <td className="td text-right tabular-nums">{i.quantity}</td>
                  <td className="td text-right tabular-nums">{formatINR(i.unitPricePaise)}</td>
                  <td className="td text-right tabular-nums">{formatINR(i.lineTotalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t border-slate-100 p-5">
            <p className="text-xs font-medium text-slate-500">Terms</p>
            <p className="mt-1 text-xs whitespace-pre-line text-slate-600">{q.terms}</p>
          </div>
        </Card>
        <div className="space-y-5">
          <Card title="Totals">
            <TotalsTable q={q} discountBps={q.discountBps} taxBps={q.taxBps} />
          </Card>
          <Card title="Details">
            <dl className="grid grid-cols-2 gap-3">
              <KV label="Valid until">
                <span className={q.expired ? 'text-red-700' : ''}>{fmtDate(q.validUntil)}</span>
              </KV>
              <KV label="Est. installation">{fmtDate(q.estInstallDate)}</KV>
              <KV label="Approval">{q.requiresApproval ? (q.approvedByName ? `Approved by ${q.approvedByName}` : 'Required') : 'Within policy'}</KV>
              <KV label="Sent">{q.sentAt && fmtDateTime(q.sentAt)}</KV>
              {q.acceptanceEvidence && <KV label="Acceptance evidence">{q.acceptanceEvidence}</KV>}
              {q.rejectionReason && <KV label="Rejection reason">{q.rejectionReason}</KV>}
              {q.approvalNote && <KV label="Approval note">{q.approvalNote}</KV>}
            </dl>
          </Card>
          {q.versions.length > 1 && (
            <Card title="Versions" padded={false}>
              <ul className="divide-y divide-slate-100">
                {q.versions.map((v: any) => (
                  <li key={v.id} className="flex items-center justify-between px-5 py-2 text-sm">
                    <Link to={`/quotations/${v.id}`} className={v.id === q.id ? 'font-semibold' : 'row-link'}>
                      v{v.version} · {formatINR(v.totalPaise, { whole: true })}
                    </Link>
                    <StatusBadge status={v.status} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      <Modal
        open={modal === 'accept'}
        onClose={() => setModal(null)}
        title="Record customer acceptance"
        footer={
          <>
            <Button onClick={() => setModal(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={busy === 'accept'}
              disabled={q.conversionBlockers.length > 0 || evidence.trim().length < 3}
              onClick={async () => {
                const r = await act('accept', { evidence });
                if (r?.order) {
                  toast.success(`Won! Order ${r.order.orderNo} created with an invoice draft.`);
                  setModal(null);
                  nav(`/orders/${r.order.id}`);
                }
              }}
            >
              Accept & convert
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">In one atomic step this will mark the lead WON, create or link the customer, create the order with an immutable snapshot of this quotation, and prepare the invoice.</p>
        {q.conversionBlockers.length > 0 ? (
          <div className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
            <p className="font-medium">Resolve before accepting:</p>
            <ul className="mt-1 list-disc pl-5">
              {q.conversionBlockers.map((b: string) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </div>
        ) : (
          <Field label="Customer confirmation evidence" className="mt-3" hint="e.g. signed copy received, email reference, WhatsApp confirmation (recorded only)">
            <textarea className="input" value={evidence} onChange={(e) => setEvidence(e.target.value)} />
          </Field>
        )}
      </Modal>
      <ReasonModal open={modal === 'reject'} title="Customer rejected the quotation" label="Customer's reason" confirmLabel="Record rejection" onClose={() => setModal(null)} onConfirm={(note) => act('reject', { note }, 'Rejection recorded').then(() => setModal(null))} />
      <ReasonModal open={modal === 'decline'} title="Return to draft" label="Why is the discount not approved?" confirmLabel="Return to draft" onClose={() => setModal(null)} onConfirm={(note) => act('reject_approval', { note }, 'Returned to draft').then(() => setModal(null))} />
    </div>
  );
}

