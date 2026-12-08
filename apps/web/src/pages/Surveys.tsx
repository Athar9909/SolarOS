import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../lib/api';
import { useAuth } from '../lib/app';
import { fmtDateTime } from '../lib/format';
import { Card, Empty, ErrorBox, Loading, Modal, PageHeader, StatusBadge, Tabs, Button } from '../components/ui';
import { SurveyForm } from './LeadDetail';

type Tab = '' | 'PLANNED' | 'COMPLETED' | 'WAIVED';

export function SurveysPage() {
  const { scope, can } = useAuth();
  const [tab, setTab] = useState<Tab>('PLANNED');
  const { data, error, loading, reload } = useApi<any>(`/surveys${tab ? `?status=${tab}` : ''}`);
  const [open, setOpen] = useState<any>(null);
  const field = scope('surveys', 'read') === 'assigned';
  return (
    <div>
      <PageHeader title={field ? 'My site surveys' : 'Site surveys'} subtitle="Roof, shading, consumption and feasibility. Calculator output is illustrative only." />
      <Card padded={false}>
        <div className="px-3 pt-2">
          <Tabs<Tab>
            value={tab}
            onChange={setTab}
            tabs={[
              { key: 'PLANNED', label: 'Planned' },
              { key: 'COMPLETED', label: 'Completed' },
              { key: 'WAIVED', label: 'Waived' },
              { key: '', label: 'All' },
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
                  {['Customer', 'Appointment', 'Surveyor', 'Proposed', 'Feasibility', 'Status', ''].map((h) => (
                    <th key={h} className="th">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.items.map((s: any) => (
                  <tr key={s.id}>
                    <td className="td">
                      <Link to={`/leads/${s.lead.id}?tab=survey`} className="font-medium row-link">
                        {s.lead.fullName}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {s.address || s.lead.city} · {s.lead.phone}
                      </p>
                    </td>
                    <td className="td">{fmtDateTime(s.appointmentAt)}</td>
                    <td className="td">{s.surveyorName ?? '—'}</td>
                    <td className="td">{s.proposedKw ? `${s.proposedKw} kW` : '—'}</td>
                    <td className="td">{s.feasibility ? s.feasibility.replace(/_/g, ' ').toLowerCase() : '—'}</td>
                    <td className="td">
                      <StatusBadge status={s.status} />
                    </td>
                    <td className="td text-right">
                      {s.status !== 'WAIVED' && (
                        <Button size="sm" onClick={() => setOpen(s)}>
                          {s.status === 'PLANNED' && can('surveys', 'update') ? 'Record result' : 'View'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty title="No surveys here" hint={field ? 'Surveys assigned to you appear here.' : 'Plan surveys from a qualified lead.'} />
          ))}
      </Card>
      {open && (
        <Modal open onClose={() => setOpen(null)} size="xl" title={`Survey — ${open.lead.fullName}`}>
          <SurveyForm
            survey={open}
            canEdit={can('surveys', 'update')}
            onSaved={() => {
              setOpen(null);
              void reload();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
