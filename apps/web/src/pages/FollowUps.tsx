import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, NotebookPen } from 'lucide-react';
import { patch, post, useApi } from '../lib/api';
import { useAuth } from '../lib/app';
import { fmtDateTime, timeAgo } from '../lib/format';
import { Badge, Button, Card, DangerButton, Empty, ErrorBox, Loading, PageHeader, ReasonModal, StageBadge, Tabs, useAction, ViewButton } from '../components/ui';

type Tab = 'overdue' | 'today' | 'upcoming' | 'completed';

export function FollowUpsPage() {
  const { scope } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) ?? 'today';
  const [mineOnly, setMineOnly] = useState(scope('activities', 'read') === 'own');
  const { data, error, loading, reload } = useApi<any>(`/follow-ups?tab=${tab}${mineOnly ? '&assigneeId=me' : ''}`);
  const { busy, run } = useAction();
  const [noteFor, setNoteFor] = useState<any>(null);

  return (
    <div>
      <PageHeader
        title="Follow-ups"
        subtitle="Overdue is computed live from the due time. Missed follow-ups escalate to the responsible employee once per day."
        actions={
          scope('activities', 'read') !== 'own' && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> Only mine
            </label>
          )
        }
      />
      <Card padded={false}>
        <div className="px-3 pt-2">
          <Tabs<Tab>
            value={tab}
            onChange={(t) => setParams({ tab: t })}
            tabs={[
              { key: 'overdue', label: 'Overdue', count: data?.counts.overdue },
              { key: 'today', label: 'Today', count: data?.counts.today },
              { key: 'upcoming', label: 'Upcoming', count: data?.counts.upcoming },
              { key: 'completed', label: 'Done / cancelled', count: data?.counts.completed },
            ]}
          />
        </div>
        <ErrorBox error={error} onRetry={reload} />
        {loading && !data && <Loading />}
        {data &&
          (data.items.length ? (
            <ul className="divide-y divide-slate-100">
              {data.items.map((f: any) => (
                <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link to={`/leads/${f.lead.id}`} className="text-sm font-medium text-ink row-link">
                        {f.lead.fullName}
                      </Link>
                      <StageBadge stage={f.lead.stage} />
                      {tab === 'overdue' && <Badge tone="amber">Overdue {timeAgo(f.dueAt).replace(' ago', '')}</Badge>}
                    </div>
                    <p className="text-sm text-slate-600">{f.title}</p>
                    <p className="text-xs text-slate-500">
                      {fmtDateTime(f.dueAt)} · {f.lead.phone ?? ''} · {f.lead.city} · {f.assigneeName}
                    </p>
                  </div>
                  {f.status === 'PENDING' ? (
                    <div className="flex flex-wrap gap-2">
                      <ViewButton to={`/leads/${f.lead.id}`} label="View lead" />
                      <Button size="sm" icon={<NotebookPen className="size-3.5" />} onClick={() => setNoteFor(f)}>
                        Add note
                      </Button>
                      <Button size="sm" variant="subtle" icon={<Check className="size-3.5" />} loading={busy === f.id} onClick={() => run(f.id, () => patch(`/follow-ups/${f.id}`, { status: 'COMPLETED' }), 'Marked done').then(reload)}>
                        Mark done
                      </Button>
                      <DangerButton kind="cancel" onClick={() => run(f.id + 'x', () => patch(`/follow-ups/${f.id}`, { status: 'CANCELLED' }), 'Follow-up cancelled — moved to Done / cancelled').then(reload)} />
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Badge tone={f.status === 'COMPLETED' ? 'green' : 'slate'}>{f.status.toLowerCase()}</Badge>
                      <ViewButton to={`/leads/${f.lead.id}`} label="View lead" />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty title={tab === 'overdue' ? 'Nothing overdue — nice work' : 'No follow-ups here'} />
          ))}
      </Card>
      <ReasonModal
        open={!!noteFor}
        title={`Note for ${noteFor?.lead.fullName ?? ''}`}
        label="Note"
        confirmLabel="Save note & complete"
        onClose={() => setNoteFor(null)}
        onConfirm={async (note) => {
          await run('note', () => post(`/leads/${noteFor.lead.id}/activities`, { type: 'NOTE', notes: note, completeFollowUpId: noteFor.id }), 'Note saved and follow-up completed');
          setNoteFor(null);
          void reload();
        }}
      />
    </div>
  );
}
