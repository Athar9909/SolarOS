import { formatINR } from '@solar/shared';
import { db, tx } from '../db/store.js';
import { log } from '../lib/log.js';
import { istDate, nowIso } from '../lib/time.js';
import { addActivity, escalationRecipients, managersOf, notify, usersWithRole } from './core.js';
import { invoiceBalance } from './finance.js';
import { retryFailedEvents } from './ingestion.js';
import { slaBreached } from './reports.js';

/**
 * Scheduled automation (database-backed, idempotent). Notifications use dedup keys that include
 * an escalation window so each issue alerts once per window, not on every run.
 */
export function runJobs() {
  const outageSources = new Set(db().integrations.filter((i) => i.simulateOutage).map((i) => i.source));
  const retried = retryFailedEvents(outageSources);
  const summary = tx((d) => {
    const now = new Date();
    const today = istDate(now);
    let sla = 0;
    let overdue = 0;
    let expired = 0;
    let dues = 0;

    for (const l of d.leads) {
      if (!slaBreached(d, l, now)) continue;
      sla++;
      const key = `sla:${l.id}`;
      notify(d, l.ownerId, { type: 'SLA_BREACH', title: `First-contact SLA missed: ${l.fullName}`, body: `${l.leadNo} has not been contacted within ${d.settings.sla.firstContactMinutes} business minutes.`, link: `/leads/${l.id}`, dedupKey: key });
      for (const m of managersOf(d, l.ownerId))
        notify(d, m, { type: 'SLA_BREACH', title: `SLA escalation: ${l.fullName}`, body: `${l.leadNo} owned by ${d.users.find((u) => u.id === l.ownerId)?.name} is not yet contacted.`, link: `/leads/${l.id}`, dedupKey: key });
    }

    for (const f of d.followUps) {
      if (f.status !== 'PENDING' || new Date(f.dueAt) >= now) continue;
      overdue++;
      const lead = d.leads.find((l) => l.id === f.leadId);
      notify(d, f.assigneeId, { type: 'FOLLOWUP_OVERDUE', title: `Overdue follow-up: ${lead?.fullName ?? ''}`, body: f.title, link: `/leads/${f.leadId}`, dedupKey: `fu:${f.id}:${today}` });
    }

    for (const q of d.quotations) {
      if ((q.status === 'SENT' || q.status === 'APPROVED') && q.validUntil < today) {
        q.status = 'EXPIRED';
        q.updatedAt = nowIso();
        expired++;
        addActivity(d, { leadId: q.leadId, type: 'QUOTATION', title: `${q.quoteNo} v${q.version} expired`, notes: `Valid until ${q.validUntil}` });
        notify(d, q.createdById, { type: 'QUOTE_EXPIRED', title: `Quotation expired: ${q.quoteNo}`, body: 'Revise and resend if the customer is still interested.', link: `/quotations/${q.id}`, dedupKey: `qexp:${q.id}` });
      }
    }

    for (const inv of d.invoices) {
      if (inv.status !== 'ISSUED' || !inv.dueDate || inv.dueDate >= today) continue;
      const bal = invoiceBalance(d, inv);
      if (bal <= 0) continue;
      dues++;
      const week = `${today.slice(0, 7)}-w${Math.ceil(Number(today.slice(8)) / 7)}`;
      for (const u of usersWithRole(d, 'FINANCE'))
        notify(d, u.id, { type: 'BALANCE_DUE', title: `Payment overdue: ${inv.invoiceNo}`, body: `${formatINR(bal)} outstanding since ${inv.dueDate}`, link: `/invoices/${inv.id}`, dedupKey: `due:${inv.id}:${week}` });
    }

    for (const e of d.outbox) if (e.status === 'PENDING') { e.status = 'DELIVERED'; e.deliveredAt = nowIso(); } // in-app only in POC
    // The unassigned queue is retried when availability, capacity or assignment settings change
    // (see retryUnassigned callers), not on a timer — managers see waiting leads via alerts instead.
    const unassignedWaiting = d.leads.filter((l) => !l.ownerId && l.stage === 'NEW').length;
    const redistribution = d.leads.filter((l) => l.needsRedistribution).length;
    if (redistribution)
      for (const m of escalationRecipients(d))
        notify(d, m, { type: 'REDISTRIBUTE', title: `${redistribution} lead(s) need redistribution`, body: 'Owner was deactivated. Reassign from the Leads page.', link: '/leads?redistribute=1', dedupKey: `redistribute:${today}:${redistribution}` });
    return { slaBreaches: sla, overdueFollowUps: overdue, quotesExpired: expired, balancesDue: dues, unassignedWaiting };
  });
  const result = { ...summary, ingestionRetried: retried, ranAt: nowIso() };
  log.info('jobs.run', result);
  return result;
}

let timer: NodeJS.Timeout | null = null;
export function startJobs(intervalSec: number) {
  if (timer) return;
  timer = setInterval(() => {
    try {
      runJobs();
    } catch (e) {
      log.error('jobs.failed', { message: (e as Error).message });
    }
  }, intervalSec * 1000);
  timer.unref();
}
