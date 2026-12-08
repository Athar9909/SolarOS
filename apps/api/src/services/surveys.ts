import { tx } from '../db/store.js';
import type { DB, Survey } from '../db/types.js';
import { badRequest, conflict, illegal, notFound } from '../lib/errors.js';
import { nowIso } from '../lib/time.js';
import { stamp, touch } from '../lib/util.js';
import { addActivity, audit, notify, requireLeadAccess, roleOf, type Ctx } from './core.js';
import { setStage } from './leads.js';

export interface SurveyInput {
  leadId: string;
  surveyorId?: string | null;
  appointmentAt?: string | null;
  address?: string;
}

function assertSurveyor(d: DB, id: string | null | undefined) {
  if (!id) return;
  const u = d.users.find((x) => x.id === id && x.active);
  if (!u) throw badRequest('Surveyor not found or inactive', { surveyorId: 'Choose an active field employee' });
  const r = roleOf(d, u);
  if (r.permissions['surveys.update'] === undefined || r.permissions['surveys.update'] === 'none') throw badRequest('Selected user cannot perform surveys', { surveyorId: 'Not a field role' });
}

export function createSurvey(ctx: Ctx, input: SurveyInput) {
  return tx((d) => {
    const lead = d.leads.find((l) => l.id === input.leadId);
    if (!lead) throw notFound('Lead');
    requireLeadAccess(ctx, lead, 'surveys', 'create');
    if (['NEW', 'CONTACTED', 'WON', 'LOST'].includes(lead.stage)) throw illegal('Qualify the lead (address, requirement, budget) before planning a site survey');
    if (d.surveys.some((s) => s.leadId === lead.id && s.status !== 'WAIVED')) throw conflict('A survey already exists for this lead');
    assertSurveyor(d, input.surveyorId);
    const survey: Survey = stamp({
      leadId: lead.id,
      surveyorId: input.surveyorId ?? null,
      appointmentAt: input.appointmentAt ? new Date(input.appointmentAt).toISOString() : null,
      address: input.address || lead.address,
      roofType: '',
      usableAreaSqft: null,
      shading: '',
      monthlyUnits: null,
      billAmountPaise: null,
      proposedKw: lead.requirementKw,
      feasibility: null,
      photosNote: '',
      notes: '',
      status: 'PLANNED' as const,
      waiveReason: null,
      completedAt: null,
    });
    d.surveys.push(survey);
    addActivity(d, { leadId: lead.id, actorId: ctx.user.id, type: 'SURVEY', title: 'Site survey planned', notes: survey.appointmentAt ? `Appointment ${survey.appointmentAt}` : '' });
    if (lead.stage === 'QUALIFIED' || lead.stage === 'NURTURE') setStage(d, lead, 'SURVEY', ctx, 'Site visit planned');
    if (survey.surveyorId)
      notify(d, survey.surveyorId, { type: 'SURVEY_ASSIGNED', title: `Site survey assigned: ${lead.fullName}`, body: `${lead.city} · ${lead.leadNo}`, link: `/surveys` });
    audit(d, ctx, 'survey.create', 'Survey', survey.id, null, { leadId: lead.id, surveyorId: survey.surveyorId });
    return survey;
  });
}

export interface SurveyPatch {
  surveyorId?: string | null;
  appointmentAt?: string | null;
  address?: string;
  roofType?: string;
  usableAreaSqft?: number | null;
  shading?: string;
  monthlyUnits?: number | null;
  billAmountPaise?: number | null;
  proposedKw?: number | null;
  feasibility?: string | null;
  photosNote?: string;
  notes?: string;
  status?: 'COMPLETED' | 'PLANNED';
}

export function updateSurvey(ctx: Ctx, id: string, patch: SurveyPatch) {
  return tx((d) => {
    const s = d.surveys.find((x) => x.id === id);
    if (!s) throw notFound('Survey');
    const lead = d.leads.find((l) => l.id === s.leadId)!;
    requireLeadAccess(ctx, lead, 'surveys', 'update');
    if (s.status === 'WAIVED') throw illegal('Survey was waived');
    if (patch.surveyorId !== undefined) {
      assertSurveyor(d, patch.surveyorId);
      if (patch.surveyorId && patch.surveyorId !== s.surveyorId)
        notify(d, patch.surveyorId, { type: 'SURVEY_ASSIGNED', title: `Site survey assigned: ${lead.fullName}`, body: lead.city, link: '/surveys' });
    }
    const before = { ...s };
    const { status, ...fields } = patch;
    Object.assign(s, fields);
    if (patch.appointmentAt) s.appointmentAt = new Date(patch.appointmentAt).toISOString();
    if (status === 'COMPLETED' && s.status !== 'COMPLETED') {
      const missing = [];
      if (!s.roofType) missing.push('roof type');
      if (!s.proposedKw) missing.push('proposed capacity');
      if (!s.feasibility) missing.push('feasibility');
      if (missing.length) throw badRequest(`To complete the survey, record: ${missing.join(', ')}`);
      s.status = 'COMPLETED';
      s.completedAt = nowIso();
      addActivity(d, {
        leadId: lead.id,
        actorId: ctx.user.id,
        type: 'SURVEY',
        title: `Site survey completed · ${s.feasibility?.replace(/_/g, ' ').toLowerCase()}`,
        notes: `${s.roofType}, ${s.usableAreaSqft ?? '?'} sq ft, shading ${s.shading || 'n/a'}, proposed ${s.proposedKw} kW`,
      });
      notify(d, lead.ownerId, { type: 'SURVEY_DONE', title: `Survey completed: ${lead.fullName}`, body: `Proposed ${s.proposedKw} kW — ready for quotation`, link: `/leads/${lead.id}?tab=survey` });
    } else {
      addActivity(d, { leadId: lead.id, actorId: ctx.user.id, type: 'SURVEY', title: 'Survey details updated' });
    }
    touch(s);
    audit(d, ctx, 'survey.update', 'Survey', s.id, { status: before.status }, { status: s.status });
    return s;
  });
}

export function waiveSurvey(ctx: Ctx, leadId: string, reason: string) {
  return tx((d) => {
    const lead = d.leads.find((l) => l.id === leadId);
    if (!lead) throw notFound('Lead');
    requireLeadAccess(ctx, lead, 'surveys', 'waive');
    if (!reason?.trim()) throw badRequest('A reason is required to waive the survey', { reason: 'Required' });
    const existing = d.surveys.find((s) => s.leadId === lead.id && s.status !== 'WAIVED');
    if (existing?.status === 'COMPLETED') throw conflict('Survey already completed');
    if (existing) {
      existing.status = 'WAIVED';
      existing.waiveReason = reason;
      touch(existing);
    } else {
      d.surveys.push(
        stamp({
          leadId: lead.id, surveyorId: null, appointmentAt: null, address: lead.address, roofType: '', usableAreaSqft: null, shading: '', monthlyUnits: null,
          billAmountPaise: null, proposedKw: lead.requirementKw, feasibility: null, photosNote: '', notes: '', status: 'WAIVED' as const, waiveReason: reason, completedAt: null,
        }),
      );
    }
    lead.surveyWaived = true;
    addActivity(d, { leadId: lead.id, actorId: ctx.user.id, type: 'SURVEY', title: 'Site survey waived by manager', notes: reason });
    if (lead.stage === 'QUALIFIED') setStage(d, lead, 'SURVEY', ctx, 'Survey waived');
    audit(d, ctx, 'survey.waive', 'Lead', lead.id, null, { surveyWaived: true }, reason);
    return lead;
  });
}
