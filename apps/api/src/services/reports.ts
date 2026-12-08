import { LEAD_SOURCES, OPEN_STAGES, SOURCE_LABELS, type LeadSource } from '@solar/shared';
import { db } from '../db/store.js';
import type { DB, Lead } from '../db/types.js';
import { badRequest } from '../lib/errors.js';
import { businessMinutesBetween, inIstRange, istDate, istDayEndUtc, istDayStartUtc, istMonthRange } from '../lib/time.js';
import { authorize, leadInScope, scopeOf, teamMemberIds, type Ctx } from './core.js';
import { activeInvoice } from './finance.js';
import { isSalesUser } from './assignment.js';

export function parseRange(from?: string, to?: string) {
  const def = istMonthRange();
  const f = from || def.from;
  const t = to || def.to;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t) || f > t) throw badRequest('Invalid date range');
  return { from: f, to: t };
}

export function slaBreached(d: DB, l: Lead, now = new Date()): boolean {
  if (!l.ownerId || l.firstContactAt || !l.assignedAt || !OPEN_STAGES.includes(l.stage)) return false;
  const s = d.settings.sla;
  return businessMinutesBetween(l.assignedAt, now, { startHour: s.businessStartHour, endHour: s.businessEndHour, workDays: s.workDays }) > s.firstContactMinutes;
}

function scopedLeads(ctx: Ctx): Lead[] {
  const d = db();
  const scope = authorize(ctx, 'reports', 'read');
  return d.leads.filter((l) => leadInScope(d, ctx, l, scope));
}

export function overview(ctx: Ctx, fromQ?: string, toQ?: string) {
  const d = db();
  const { from, to } = parseRange(fromQ, toQ);
  const leads = scopedLeads(ctx);
  const leadIds = new Set(leads.map((l) => l.id));
  const cohort = leads.filter((l) => inIstRange(l.createdAt, from, to));
  const endUtc = istDayEndUtc(to).toISOString();
  const now = new Date();
  const open = leads.filter((l) => OPEN_STAGES.includes(l.stage));

  const orders = d.orders.filter((o) => leadIds.has(o.leadId));
  const orderIds = new Set(orders.map((o) => o.id));
  const booked = orders.filter((o) => o.status !== 'CANCELLED' && inIstRange(o.convertedAt, from, to));
  const invoices = d.invoices.filter((i) => orderIds.has(i.orderId));
  const issuedInRange = invoices.filter((i) => i.issuedAt && i.status !== 'DRAFT' && (i.status !== 'VOID' || (i.voidedAt ?? '') > endUtc) && inIstRange(i.issuedAt, from, to));
  const invIds = new Set(invoices.map((i) => i.id));
  const payments = d.payments.filter((p) => invIds.has(p.invoiceId));
  const confirmedInRange = payments.filter((p) => (p.status === 'CONFIRMED' || p.status === 'REVERSED') && p.paidOn >= from && p.paidOn <= to);
  const reversalsInRange = payments.filter((p) => p.status === 'REVERSED' && inIstRange(p.reversedAt, from, to));
  const collections = confirmedInRange.reduce((a, p) => a + p.amountPaise, 0) - reversalsInRange.reduce((a, p) => a + p.amountPaise, 0);

  // Outstanding as of the selected end date
  let outstanding = 0;
  for (const inv of invoices) {
    if (!inv.issuedAt || inv.issuedAt >= endUtc) continue;
    if (inv.status === 'VOID' && (inv.voidedAt ?? '') < endUtc) continue;
    const paid = payments
      .filter((p) => p.invoiceId === inv.id && p.paidOn <= to && p.confirmedAt && p.confirmedAt < endUtc && (p.status === 'CONFIRMED' || (p.status === 'REVERSED' && (p.reversedAt ?? '') >= endUtc)))
      .reduce((a, p) => a + p.amountPaise, 0);
    outstanding += Math.max(inv.totalPaise - paid, 0);
  }

  const won = cohort.filter((l) => l.stage === 'WON').length;
  const overdueFollowUps = d.followUps.filter((f) => f.status === 'PENDING' && leadIds.has(f.leadId) && new Date(f.dueAt) < now).length;
  const slaOverdue = open.filter((l) => slaBreached(d, l, now));

  // Funnel by first acquisition source (other touchpoints shown separately)
  const sources = LEAD_SOURCES.map((s) => {
    const rows = cohort.filter((l) => l.source === s);
    const repeat = d.touchpoints.filter((t) => !t.isOriginal && t.source === s && leadIds.has(t.leadId) && inIstRange(t.receivedAt, from, to)).length;
    return {
      source: s,
      label: SOURCE_LABELS[s as LeadSource],
      leads: rows.length,
      contacted: rows.filter((l) => l.furthestRank >= 1).length,
      qualified: rows.filter((l) => l.furthestRank >= 2).length,
      quoted: rows.filter((l) => l.furthestRank >= 4).length,
      won: rows.filter((l) => l.stage === 'WON').length,
      lost: rows.filter((l) => l.stage === 'LOST').length,
      repeatTouchpoints: repeat,
      bookedPaise: booked.filter((o) => rows.some((l) => l.id === o.leadId)).reduce((a, o) => a + o.totalPaise, 0),
    };
  }).filter((r) => r.leads || r.repeatTouchpoints);

  const employees = employeeMetrics(ctx, d, from, to);

  // Daily new leads for the trend chart
  const days: { date: string; leads: number }[] = [];
  for (let t = istDayStartUtc(from).getTime(); t < istDayEndUtc(to).getTime() && days.length < 93; t += 86400000) {
    const ymd = istDate(new Date(t));
    days.push({ date: ymd, leads: cohort.filter((l) => istDate(l.createdAt) === ymd).length });
  }

  const recent = d.activities
    .filter((a) => (a.leadId && leadIds.has(a.leadId)) || (a.orderId && orderIds.has(a.orderId)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 14)
    .map((a) => ({ ...a, actorName: d.users.find((u) => u.id === a.actorId)?.name ?? 'System', leadName: d.leads.find((l) => l.id === a.leadId)?.fullName ?? '' }));

  const hasFinance = scopeOf(ctx.role, 'payments', 'read') !== 'none';
  const salesView = ['all', 'team', 'own'].includes(scopeOf(ctx.role, 'leads', 'read'));

  return {
    range: { from, to },
    view: { finance: hasFinance, sales: salesView },
    kpis: {
      newLeads: cohort.length,
      assigned: open.filter((l) => l.ownerId).length,
      unassigned: open.filter((l) => !l.ownerId).length,
      needsRedistribution: open.filter((l) => l.needsRedistribution).length,
      slaOverdue: slaOverdue.length,
      overdueFollowUps,
      openLeads: open.length,
      won,
      conversionPct: cohort.length ? Math.round((won / cohort.length) * 1000) / 10 : 0,
      bookedSalesPaise: booked.reduce((a, o) => a + o.totalPaise, 0),
      bookedOrders: booked.length,
      invoicedPaise: issuedInRange.reduce((a, i) => a + i.totalPaise, 0),
      collectionsPaise: collections,
      outstandingPaise: outstanding,
      installationBacklog: orders.filter((o) => o.status === 'OPEN' && o.projectStatus !== 'HANDOVER_COMPLETE').length,
      pendingPayments: payments.filter((p) => p.status === 'PENDING').length,
    },
    sources,
    employees,
    trend: days,
    stageCounts: OPEN_STAGES.concat(['WON', 'LOST']).map((s) => ({ stage: s, count: leads.filter((l) => l.stage === s).length })),
    recent,
  };
}

/** Sales credit = owner at conversion (order.salesOwnerId); workload = current owner. */
export function employeeMetrics(ctx: Ctx, d: DB, from: string, to: string) {
  const scope = scopeOf(ctx.role, 'reports', 'read');
  const team = scope === 'team' ? teamMemberIds(d, ctx.user.id) : null;
  const now = new Date();
  return d.users
    .filter((u) => isSalesUser(d, u))
    .filter((u) => scope === 'all' || (team ? team.has(u.id) : u.id === ctx.user.id))
    .map((u) => {
      const owned = d.leads.filter((l) => l.ownerId === u.id);
      const assignedInRange = d.assignmentHistory.filter((h) => h.toUserId === u.id && inIstRange(h.assignedAt, from, to)).length;
      const wonOrders = d.orders.filter((o) => o.salesOwnerId === u.id && o.status !== 'CANCELLED' && inIstRange(o.convertedAt, from, to));
      const bookedPaise = wonOrders.reduce((a, o) => a + o.totalPaise, 0);
      const lost = owned.filter((l) => l.stage === 'LOST' && inIstRange(l.updatedAt, from, to)).length;
      const contacted = owned.filter((l) => l.firstContactAt && inIstRange(l.firstContactAt, from, to)).length;
      const monthsInRange = Math.max(1, Math.round((istDayEndUtc(to).getTime() - istDayStartUtc(from).getTime()) / (30.4 * 86400000)));
      const target = u.monthlyTargetPaise * monthsInRange;
      return {
        id: u.id,
        name: u.name,
        employeeCode: u.employeeCode,
        active: u.active,
        acceptingLeads: u.acceptingLeads,
        assigned: assignedInRange,
        activeLeads: owned.filter((l) => OPEN_STAGES.includes(l.stage)).length,
        contacted,
        won: wonOrders.length,
        lost,
        conversionPct: assignedInRange ? Math.round((wonOrders.length / assignedInRange) * 1000) / 10 : 0,
        bookedPaise,
        targetPaise: target,
        attainmentPct: target ? Math.round((bookedPaise / target) * 1000) / 10 : 0,
        overdueFollowUps: d.followUps.filter((f) => f.assigneeId === u.id && f.status === 'PENDING' && new Date(f.dueAt) < now).length,
      };
    })
    .sort((a, b) => b.bookedPaise - a.bookedPaise || b.won - a.won);
}

export function financeReport(ctx: Ctx, fromQ?: string, toQ?: string) {
  const d = db();
  const { from, to } = parseRange(fromQ, toQ);
  const leads = scopedLeads(ctx);
  const leadIds = new Set(leads.map((l) => l.id));
  const orders = d.orders.filter((o) => leadIds.has(o.leadId));
  const rows = orders.map((o) => {
    const inv = activeInvoice(d, o.id);
    const paid = inv ? d.payments.filter((p) => p.invoiceId === inv.id && p.status === 'CONFIRMED').reduce((a, p) => a + p.amountPaise, 0) : 0;
    const lead = d.leads.find((l) => l.id === o.leadId)!;
    return {
      orderNo: o.orderNo,
      customer: lead.fullName,
      convertedOn: istDate(o.convertedAt),
      status: o.status,
      projectStatus: o.projectStatus,
      totalPaise: o.totalPaise,
      invoiceNo: inv?.invoiceNo ?? null,
      invoiceStatus: inv?.status ?? null,
      paidPaise: paid,
      balancePaise: inv?.status === 'ISSUED' ? inv.totalPaise - paid : o.totalPaise,
    };
  });
  const orderIds = new Set(orders.map((o) => o.id));
  const invIds = new Set(d.invoices.filter((i) => orderIds.has(i.orderId)).map((i) => i.id));
  const byMethod: Record<string, number> = {};
  for (const p of d.payments)
    if (invIds.has(p.invoiceId) && p.status === 'CONFIRMED' && p.paidOn >= from && p.paidOn <= to) byMethod[p.method] = (byMethod[p.method] ?? 0) + p.amountPaise;
  return { range: { from, to }, orders: rows, collectionsByMethod: byMethod };
}
