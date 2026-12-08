import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { computeQuoteTotals, type CallOutcome, type DocCategory, type LeadSource, type LeadStage } from '@solar/shared';
import { replaceDb } from '../db/store.js';
import type { Activity, ActivityType, DB, Document, Invoice, Lead, Order, Payment, Quotation, Settings, User } from '../db/types.js';
import { config } from '../lib/config.js';
import { addDays, istDate, istDayStartUtc } from '../lib/time.js';
import { nextNumber } from '../lib/util.js';
import { DEFAULT_ROLES } from './roles.js';
import { minimalPdf, samplePng } from './samplefiles.js';

// Deterministic ids for reference data so sessions survive a demo reset.
const ID = {
  branchLko: '00000000-0000-4000-8000-0000000000b1',
  branchKnp: '00000000-0000-4000-8000-0000000000b2',
  teamSales: '00000000-0000-4000-8000-0000000000c1',
  teamField: '00000000-0000-4000-8000-0000000000c2',
  teamFin: '00000000-0000-4000-8000-0000000000c3',
  admin: '00000000-0000-4000-8000-000000000001',
  manager: '00000000-0000-4000-8000-000000000002',
  amit: '00000000-0000-4000-8000-000000000011',
  neha: '00000000-0000-4000-8000-000000000012',
  rohit: '00000000-0000-4000-8000-000000000013',
  sameer: '00000000-0000-4000-8000-000000000014',
  field: '00000000-0000-4000-8000-000000000021',
  finance: '00000000-0000-4000-8000-000000000031',
};

export const DEFAULT_SETTINGS: Settings = {
  assignment: { enabled: true, strategy: 'ROUND_ROBIN', defaultCapacity: 50, territoryEnabled: false },
  sla: { firstContactMinutes: 30, businessStartHour: 9, businessEndHour: 19, workDays: [1, 2, 3, 4, 5, 6], escalationUserIds: [ID.manager] },
  quotation: {
    discountApprovalThresholdBps: 1000,
    defaultTaxBps: 1250,
    validityDays: 15,
    defaultTerms:
      '1. 30% advance on order confirmation; balance before handover.\n2. Prices are illustrative sample data, not a market offer.\n3. Net-metering approval timelines depend on the DISCOM.\n4. Workmanship warranty 5 years (sample); equipment warranty per manufacturer.',
  },
  invoice: { autoIssueOnConversion: false, paymentTermsDays: 15, prefix: 'SAMPLE-INV' },
  documents: { requiredForOrder: ['ELECTRICITY_BILL'], requiredForClosure: ['INSTALLATION_CERTIFICATE'], maxSizeMb: 10 },
  pricing: [
    { id: 'p-panel', kind: 'PANEL', description: 'Mono PERC 545 Wp solar module (demo spec)', unitPricePaise: 15_000_00 },
    { id: 'p-inv2', kind: 'INVERTER', description: '2 kW on-grid string inverter', unitPricePaise: 26_000_00 },
    { id: 'p-inv3', kind: 'INVERTER', description: '3 kW on-grid string inverter', unitPricePaise: 32_000_00 },
    { id: 'p-inv5', kind: 'INVERTER', description: '5 kW on-grid string inverter', unitPricePaise: 48_000_00 },
    { id: 'p-inv10', kind: 'INVERTER', description: '10 kW on-grid string inverter', unitPricePaise: 85_000_00 },
    { id: 'p-mount', kind: 'MOUNTING', description: 'GI mounting structure (per kW)', unitPricePaise: 6_000_00 },
    { id: 'p-labour', kind: 'LABOUR', description: 'Installation, wiring & commissioning (per kW)', unitPricePaise: 4_000_00 },
    { id: 'p-net', kind: 'OPTIONAL', description: 'Net-meter application support', unitPricePaise: 8_000_00 },
    { id: 'p-earth', kind: 'OPTIONAL', description: 'Lightning arrester & earthing kit', unitPricePaise: 6_500_00 },
    { id: 'p-wifi', kind: 'OPTIONAL', description: 'Remote monitoring (Wi-Fi) module', unitPricePaise: 4_500_00 },
  ],
  packages: [
    { id: 'pkg2', name: '2 kW starter', capacityKw: 2, items: [{ catalogId: 'p-panel', quantity: 4 }, { catalogId: 'p-inv2', quantity: 1 }, { catalogId: 'p-mount', quantity: 2 }, { catalogId: 'p-labour', quantity: 2 }, { catalogId: 'p-net', quantity: 1 }] },
    { id: 'pkg3', name: '3 kW standard home', capacityKw: 3, items: [{ catalogId: 'p-panel', quantity: 6 }, { catalogId: 'p-inv3', quantity: 1 }, { catalogId: 'p-mount', quantity: 3 }, { catalogId: 'p-labour', quantity: 3 }, { catalogId: 'p-net', quantity: 1 }] },
    { id: 'pkg5', name: '5 kW large home', capacityKw: 5, items: [{ catalogId: 'p-panel', quantity: 10 }, { catalogId: 'p-inv5', quantity: 1 }, { catalogId: 'p-mount', quantity: 5 }, { catalogId: 'p-labour', quantity: 5 }, { catalogId: 'p-net', quantity: 1 }] },
    { id: 'pkg10', name: '10 kW commercial', capacityKw: 10, items: [{ catalogId: 'p-panel', quantity: 19 }, { catalogId: 'p-inv10', quantity: 1 }, { catalogId: 'p-mount', quantity: 10 }, { catalogId: 'p-labour', quantity: 10 }, { catalogId: 'p-net', quantity: 1 }, { catalogId: 'p-earth', quantity: 1 }] },
  ],
  warrantyYears: 5,
};

function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildSeedDb(): DB {
  // Only fictional seed records use deterministic IDs. New user records still use
  // random UUIDs. Stable sample URLs must resolve across fresh Vercel instances.
  let sequence = 0;
  const uid = () => {
    const bytes = crypto.createHash('sha1').update(`solaros-demo-v1:${sequence++}`).digest().subarray(0, 16);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  const nowMs = Date.now();
  const nowIsoStr = new Date(nowMs).toISOString();
  const rand = rng(20261207);
  const pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)];
  /** IST wall-clock time N days ago. Past days are clamped to before now; negative N (future due dates) are not. */
  const at = (daysAgo: number, hour = 11, min = 0) => {
    const ymd = istDate(new Date(nowMs - daysAgo * 86400000));
    const t = istDayStartUtc(ymd).getTime() + (hour * 60 + min) * 60000;
    return new Date(daysAgo < 0 ? t : Math.min(t, nowMs - 10 * 60000)).toISOString();
  };
  const istHourNow = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date(nowMs)));
  const plusH = (iso: string, h: number) => new Date(Math.min(new Date(iso).getTime() + h * 3600000, nowMs - 5 * 60000)).toISOString();

  const hash = bcrypt.hashSync('Demo@123', 10);
  const base = (createdAt = nowIsoStr) => ({ id: uid(), createdAt, updatedAt: createdAt });

  const d: DB = {
    meta: { schemaVersion: 1, seededAt: nowIsoStr, demo: true },
    counters: {},
    company: {
      id: uid(),
      name: 'SunRise Rooftop Solar (Demo)',
      legalName: 'SunRise Rooftop Solar Pvt Ltd (fictional)',
      address: '12 Sample Street, Gomti Nagar, Lucknow 226010',
      phone: '+91 90000 00000',
      email: 'hello@solaros.example',
      gstin: '09AAAAA0000A1Z5',
      timezone: 'Asia/Kolkata',
    },
    settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
    branches: [
      { id: ID.branchLko, createdAt: nowIsoStr, updatedAt: nowIsoStr, name: 'Lucknow (HQ)', code: 'LKO', address: 'Gomti Nagar, Lucknow', cities: ['Lucknow', 'Barabanki', 'Unnao'] },
      { id: ID.branchKnp, createdAt: nowIsoStr, updatedAt: nowIsoStr, name: 'Kanpur', code: 'KNP', address: 'Swaroop Nagar, Kanpur', cities: ['Kanpur'] },
    ],
    roles: DEFAULT_ROLES.map((r, i) => ({ id: `00000000-0000-4000-8000-0000000000a${i + 1}`, createdAt: nowIsoStr, updatedAt: nowIsoStr, system: true, ...r })),
    users: [],
    teams: [],
    sessions: [],
    integrations: [
      { source: 'META', enabled: true, simulateOutage: false, mode: 'SIMULATED', description: 'Lead Ads webhook → fetch permitted lead fields (simulated adapter)' },
      { source: 'GOOGLE', enabled: true, simulateOutage: false, mode: 'SIMULATED', description: 'Lead form extension webhook (simulated adapter)' },
      { source: 'JUSTDIAL', enabled: true, simulateOutage: false, mode: 'SIMULATED', description: 'Partner API / approved export — to be confirmed with client (simulated)' },
      { source: 'MANUAL', enabled: true, simulateOutage: false, mode: 'SIMULATED', description: 'Walk-ins, referrals and phone enquiries entered by staff' },
    ],
    ingestionEvents: [],
    leads: [],
    touchpoints: [],
    assignmentPolicy: { cursorEmployeeCode: null },
    assignmentHistory: [],
    activities: [],
    followUps: [],
    notifications: [],
    customers: [],
    surveys: [],
    documents: [],
    quotations: [],
    orders: [],
    invoices: [],
    payments: [],
    warranties: [],
    auditLogs: [],
    outbox: [],
  };
  const role = (key: string) => d.roles.find((r) => r.key === key)!.id;

  const mkUser = (id: string, name: string, email: string, roleKey: string, code: string, extra: Partial<User> = {}): User => ({
    id, createdAt: at(120), updatedAt: at(120), name, email, passwordHash: hash, roleId: role(roleKey), phone: '', employeeCode: code,
    department: 'Sales', managerId: null, teamId: null, branchId: ID.branchLko, territory: 'Lucknow', active: true, acceptingLeads: roleKey === 'SALES',
    capacity: null, monthlyTargetPaise: 0, joiningDate: '2025-04-01', ...extra,
  });
  d.users.push(
    mkUser(ID.admin, 'Vikram Rao', 'admin@solaros.example', 'ADMIN', 'E001', { department: 'Management', phone: '+919000000101', joiningDate: '2021-06-01' }),
    mkUser(ID.manager, 'Priya Sharma', 'manager@solaros.example', 'MANAGER', 'E002', { managerId: ID.admin, teamId: ID.teamSales, phone: '+919000000102', joiningDate: '2022-02-14' }),
    mkUser(ID.amit, 'Amit Verma', 'amit@solaros.example', 'SALES', 'S101', { managerId: ID.manager, teamId: ID.teamSales, phone: '+919000000111', monthlyTargetPaise: 6_00_000_00, joiningDate: '2023-07-10' }),
    mkUser(ID.neha, 'Neha Gupta', 'neha@solaros.example', 'SALES', 'S102', { managerId: ID.manager, teamId: ID.teamSales, phone: '+919000000112', monthlyTargetPaise: 6_00_000_00, joiningDate: '2024-01-08' }),
    mkUser(ID.rohit, 'Rohit Yadav', 'rohit@solaros.example', 'SALES', 'S103', { managerId: ID.manager, teamId: ID.teamSales, phone: '+919000000113', monthlyTargetPaise: 5_00_000_00, joiningDate: '2024-09-02' }),
    mkUser(ID.sameer, 'Sameer Khan', 'sameer@solaros.example', 'SALES', 'S104', { managerId: ID.manager, teamId: ID.teamSales, phone: '+919000000114', branchId: ID.branchKnp, territory: 'Kanpur', acceptingLeads: false, monthlyTargetPaise: 4_00_000_00, joiningDate: '2025-03-17' }),
    mkUser(ID.field, 'Suresh Kumar', 'field@solaros.example', 'FIELD', 'F201', { department: 'Operations', managerId: ID.manager, teamId: ID.teamField, phone: '+919000000121', joiningDate: '2023-01-05' }),
    mkUser(ID.finance, 'Kavita Joshi', 'finance@solaros.example', 'FINANCE', 'A301', { department: 'Finance', managerId: ID.admin, teamId: ID.teamFin, phone: '+919000000131', joiningDate: '2022-11-21' }),
  );
  d.teams.push(
    { id: ID.teamSales, createdAt: at(120), updatedAt: at(120), name: 'Lucknow Sales', managerId: ID.manager, branchId: ID.branchLko, description: 'Residential rooftop sales — Lucknow & Kanpur' },
    { id: ID.teamField, createdAt: at(120), updatedAt: at(120), name: 'Survey & Installation', managerId: ID.manager, branchId: ID.branchLko, description: 'Site surveys, installation and handover' },
    { id: ID.teamFin, createdAt: at(120), updatedAt: at(120), name: 'Finance', managerId: ID.admin, branchId: ID.branchLko, description: 'Invoicing and collections' },
  );

  // ---------- helpers that write consistent records ----------
  const act = (leadId: string | null, type: ActivityType, title: string, when: string, actorId: string | null, extra: Partial<Activity> = {}) =>
    d.activities.push({ id: uid(), leadId, orderId: null, actorId, type, title, notes: '', outcome: null, durationSec: null, at: when, createdAt: when, ...extra });
  const auditLog = (action: string, entityType: string, entityId: string, when: string, actorId: string | null, after: unknown = null) =>
    d.auditLogs.push({ id: uid(), at: when, actorId, action, entityType, entityId, outcome: 'SUCCESS', before: null, after, requestId: null, note: 'seed' });
  const RANK: Record<string, number> = { NEW: 0, CONTACTED: 1, QUALIFIED: 2, SURVEY: 3, QUOTATION_SENT: 4, NEGOTIATION: 5, WON: 6 };
  const STAGE_TXT: Record<string, string> = { NEW: 'New', CONTACTED: 'Contacted', QUALIFIED: 'Qualified', SURVEY: 'Site survey', QUOTATION_SENT: 'Quotation sent', NEGOTIATION: 'Negotiation', WON: 'Won', LOST: 'Lost', NURTURE: 'Nurture' };
  const stage = (l: Lead, to: LeadStage, when: string, actor: string | null, note = '') => {
    act(l.id, 'STAGE_CHANGE', `Stage: ${STAGE_TXT[l.stage]} → ${STAGE_TXT[to]}`, when, actor, { notes: note });
    l.stage = to;
    l.furthestRank = Math.max(l.furthestRank, RANK[to] ?? 0);
    l.updatedAt = when;
    l.version++;
  };
  const writeFile = (buf: Buffer, ext: string) => {
    const key = `${uid()}.${ext}`;
    fs.mkdirSync(config.uploadDir, { recursive: true });
    fs.writeFileSync(path.join(config.uploadDir, key), buf);
    return { key, size: buf.length };
  };
  const addDoc = (l: Lead, category: DocCategory, when: string, uploader: string, status: Document['status'], reviewer: string | null, name: string, orderId: string | null = null) => {
    const isPng = category === 'ROOFTOP_PHOTOS';
    const f = isPng ? writeFile(samplePng(), 'png') : writeFile(minimalPdf(name.replace(/\.(pdf|png)$/, ''), [`Customer: ${l.fullName}`, `Reference: ${l.leadNo}`, `City: ${l.city}`, 'All details on this document are fictional.']), 'pdf');
    const doc: Document = {
      ...base(when), leadId: l.id, orderId, category, status, currentVersion: 1,
      versions: [{ version: 1, fileKey: f.key, originalName: name, mime: isPng ? 'image/png' : 'application/pdf', size: f.size, uploaderId: uploader, uploadedAt: when, status, reviewerId: reviewer, reviewedAt: reviewer ? plusH(when, 2) : null, reviewNote: status === 'APPROVED' ? 'Looks good' : null }],
    };
    d.documents.push(doc);
    act(l.id, 'DOCUMENT', `${category === 'ELECTRICITY_BILL' ? 'Electricity bill' : category === 'INSTALLATION_CERTIFICATE' ? 'Installation completion certificate' : category === 'ROOFTOP_PHOTOS' ? 'Rooftop photos' : category} uploaded`, when, uploader, { notes: status === 'PENDING_REVIEW' ? 'Pending review' : '' });
    if (reviewer && status === 'APPROVED') act(l.id, 'DOCUMENT', 'Document approved (v1)', plusH(when, 2), reviewer);
    return doc;
  };
  const priceFor = (kw: number) => {
    const pkg = d.settings.packages.reduce((best, p) => (Math.abs(p.capacityKw - kw) < Math.abs(best.capacityKw - kw) ? p : best));
    return pkg;
  };
  const mkQuote = (l: Lead, when: string, actor: string, status: Quotation['status'], discountBps = 0): Quotation => {
    const pkg = priceFor(l.requirementKw ?? 3);
    const items = pkg.items.map((it) => {
      const c = d.settings.pricing.find((p) => p.id === it.catalogId)!;
      return { kind: c.kind, description: c.description, quantity: it.quantity, unitPricePaise: c.unitPricePaise };
    });
    const t = computeQuoteTotals(items, discountBps, d.settings.quotation.defaultTaxBps);
    const q: Quotation = {
      ...base(when), quoteNo: nextNumber(d, 'quote', 'SQ', 4, true), leadId: l.id, version: 1, previousVersionId: null, supersededById: null, status,
      customerName: l.fullName, address: l.address, capacityKw: pkg.capacityKw,
      items: items.map((it, i) => ({ id: uid(), ...it, lineTotalPaise: t.lines[i] })),
      discountBps, taxBps: d.settings.quotation.defaultTaxBps, subtotalPaise: t.subtotalPaise, discountPaise: t.discountPaise, taxablePaise: t.taxablePaise, taxPaise: t.taxPaise, totalPaise: t.totalPaise,
      validUntil: addDays(istDate(when), d.settings.quotation.validityDays), notes: '', terms: d.settings.quotation.defaultTerms, estInstallDate: addDays(istDate(when), 21),
      requiresApproval: discountBps > d.settings.quotation.discountApprovalThresholdBps, submittedAt: when, approvedById: discountBps > 1000 ? ID.manager : null, approvedAt: status === 'PENDING_APPROVAL' ? null : when,
      approvalNote: null, sentAt: ['SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'].includes(status) ? when : null, acceptedAt: null, acceptedById: null, acceptanceEvidence: null,
      rejectedAt: null, rejectionReason: null, createdById: actor,
    };
    d.quotations.push(q);
    act(l.id, 'QUOTATION', `${q.quoteNo} v1 drafted`, when, actor);
    if (q.sentAt) act(l.id, 'QUOTATION', `${q.quoteNo} v1: sent to customer (simulated)`, when, actor);
    return q;
  };

  // ---------- historical lead stories ----------
  const FIRST = ['Rajesh', 'Sunita', 'Anil', 'Kavya', 'Deepak', 'Ritu', 'Manoj', 'Shalini', 'Pankaj', 'Neelam', 'Harish', 'Geeta', 'Vinod', 'Rekha', 'Alok', 'Swati', 'Sanjay', 'Preeti', 'Ashok', 'Nidhi', 'Gaurav', 'Pallavi', 'Mukesh', 'Anjali', 'Sachin', 'Komal'];
  const LAST = ['Sample-Tripathi', 'Sample-Dubey', 'Sample-Shukla', 'Sample-Awasthi', 'Sample-Chauhan', 'Sample-Bajpai', 'Sample-Rastogi', 'Sample-Kapoor', 'Sample-Nigam', 'Sample-Mehrotra'];
  const CITIES = ['Lucknow', 'Lucknow', 'Lucknow', 'Lucknow', 'Kanpur', 'Barabanki', 'Unnao', 'Kanpur'];
  const LOCALITIES = ['Indira Nagar', 'Aliganj', 'Gomti Nagar Extn', 'Jankipuram', 'Vikas Nagar', 'Hazratganj', 'Mahanagar', 'Rajajipuram'];
  const CAMPAIGNS: Record<string, string[]> = { META: ['Rooftop demo — Diwali', 'Lookalike homeowners'], GOOGLE: ['Search: rooftop solar Lucknow', 'Search: solar panel price'], JUSTDIAL: ['Justdial listing enquiry'], MANUAL: ['Walk-in / referral', 'Customer referral'] };
  const sourceFor = () => {
    const r = rand();
    return (r < 0.4 ? 'META' : r < 0.7 ? 'GOOGLE' : r < 0.9 ? 'JUSTDIAL' : 'MANUAL') as LeadSource;
  };
  const sales = [ID.amit, ID.neha, ID.rohit, ID.sameer];
  // Where a lead of a given age has got to. Rates follow a typical residential rooftop funnel:
  // most enquiries are lost or parked; roughly one in six older leads converts.
  const finalFor = (age: number): LeadStage => {
    const r = rand();
    if (age > 60) return r < 0.17 ? 'WON' : r < 0.87 ? 'LOST' : 'NURTURE';
    if (age > 30) return r < 0.17 ? 'WON' : r < 0.67 ? 'LOST' : r < 0.82 ? 'NURTURE' : r < 0.92 ? 'NEGOTIATION' : 'QUOTATION_SENT';
    if (age > 8) return r < 0.15 ? 'WON' : r < 0.4 ? 'LOST' : r < 0.48 ? 'NURTURE' : r < 0.65 ? 'QUOTATION_SENT' : r < 0.75 ? 'SURVEY' : r < 0.85 ? 'QUALIFIED' : 'NEGOTIATION';
    if (age > 2) return r < 0.4 ? 'CONTACTED' : r < 0.7 ? 'QUALIFIED' : r < 0.85 ? 'SURVEY' : 'LOST';
    return r < 0.7 ? 'CONTACTED' : r < 0.92 ? 'QUALIFIED' : 'LOST';
  };

  let phoneN = 0;
  const makeLead = (age: number, opts: { source?: LeadSource; owner?: string | null; final?: LeadStage; kw?: number; hour?: number } = {}): Lead => {
    phoneN++;
    const source = opts.source ?? sourceFor();
    const first = pick(FIRST);
    const city = pick(CITIES);
    const created = at(age, opts.hour ?? 9 + Math.floor(rand() * 9), Math.floor(rand() * 60));
    const kw = opts.kw ?? pick([2, 3, 3, 3, 3, 5, 5, 10]);
    const lead: Lead = {
      ...base(created), leadNo: nextNumber(d, 'lead', 'LD', 4), source, campaign: pick(CAMPAIGNS[source]), fullName: `${first} ${pick(LAST)}`,
      phone: `+9190000${String(10000 + phoneN).slice(-5)}`, email: rand() > 0.45 ? `${first.toLowerCase()}.${phoneN}@example.com` : null,
      city, postalCode: city === 'Kanpur' ? '208002' : '2260' + String(10 + phoneN).slice(-2), address: '', systemInterestKw: kw, message: pick(['Interested in rooftop solar', 'Electricity bill too high', 'Need subsidy details', '']),
      consentStatus: 'GRANTED', stage: 'NEW', furthestRank: 0, ownerId: null, branchId: city === 'Kanpur' ? ID.branchKnp : ID.branchLko, assignedAt: null, firstContactAt: null,
      requirementKw: kw, estimatedBudgetPaise: null, lostReason: null, lostNote: null, needsRedistribution: false, surveyWaived: false, customerId: null, parentLeadId: null, wonAt: null,
      createdById: source === 'MANUAL' ? (opts.owner ?? ID.amit) : null, version: 1,
    };
    d.leads.push(lead);
    const evId = uid();
    if (source !== 'MANUAL') {
      d.ingestionEvents.push({
        ...base(created), source, externalEventId: `${source.toLowerCase()}-hist-${phoneN}`, correlationId: uid(), status: 'PROCESSED', leadId: lead.id,
        normalized: { source, externalEventId: `${source.toLowerCase()}-hist-${phoneN}`, externalLeadId: null, campaign: lead.campaign, adGroup: null, receivedAt: created, fullName: lead.fullName, phone: lead.phone, email: lead.email, city, postalCode: lead.postalCode, systemInterestKw: kw, message: lead.message, consentStatus: 'GRANTED', rawPayloadRef: null },
        originalInput: { fullName: lead.fullName, phone: lead.phone, city, campaign: lead.campaign }, errorCode: null, errorMessage: null, candidateLeadIds: [], reviewState: null, reviewNote: null,
        deliveryCount: 1, attempts: 1, nextRetryAt: null, processedAt: created, assignedEmployeeId: opts.owner === null ? null : (opts.owner ?? null), assignmentStatus: 'ASSIGNED',
      });
    }
    d.touchpoints.push({ id: uid(), leadId: lead.id, source, campaign: lead.campaign, eventId: source !== 'MANUAL' ? evId : null, isOriginal: true, receivedAt: created });
    act(lead.id, 'SOURCE', `Lead captured from ${{ META: 'Meta Ads', GOOGLE: 'Google Ads', JUSTDIAL: 'Justdial', MANUAL: 'Manual', CSV: 'CSV Import' }[source]}`, created, null, { notes: `Campaign: ${lead.campaign} · Interest: ${kw} kW` });
    if (opts.owner !== null) {
      const owner = opts.owner ?? sales[(phoneN - 1) % (age > 14 ? 4 : 3)];
      const when = plusH(created, 0.02);
      lead.ownerId = owner;
      lead.assignedAt = when;
      const ev = d.ingestionEvents.find((e) => e.leadId === lead.id);
      if (ev) ev.assignedEmployeeId = owner;
      d.assignmentHistory.push({ id: uid(), leadId: lead.id, fromUserId: null, toUserId: owner, mode: 'AUTO', reason: 'Round robin · New lead', actorId: null, assignedAt: when });
      act(lead.id, 'ASSIGNMENT', `Assigned to ${d.users.find((u) => u.id === owner)!.name}`, when, null, { notes: 'Round robin · New lead' });
    } else {
      act(lead.id, 'SYSTEM', 'Placed in unassigned queue', created, null, { notes: 'No eligible sales employee at the time' });
    }
    return lead;
  };

  const progress = (lead: Lead, final: LeadStage, age: number) => {
    const owner = lead.ownerId!;
    const t0 = lead.createdAt;
    const day = (n: number, h = 11) => {
      const dd = Math.min(n, age);
      return plusH(at(age - dd, h, 15), 0);
    };
    if (final === 'NEW') return;
    // first call
    const callAt = plusH(t0, 0.3 + rand() * 2);
    const outcome: CallOutcome = final === 'LOST' && rand() < 0.3 ? 'NOT_INTERESTED' : 'CONNECTED';
    act(lead.id, 'CALL', `Call · ${outcome === 'CONNECTED' ? 'Connected' : 'Not interested'}`, callAt, owner, { outcome, durationSec: 120 + Math.floor(rand() * 400), notes: outcome === 'CONNECTED' ? 'Discussed requirement and monthly bill. Customer keen on subsidy details.' : 'Customer not interested right now.' });
    lead.firstContactAt = callAt;
    stage(lead, 'CONTACTED', callAt, owner, 'First successful contact logged');
    if (final === 'CONTACTED') {
      d.followUps.push({ ...base(callAt), leadId: lead.id, assigneeId: owner, title: 'Share subsidy details & qualify', notes: '', dueAt: rand() < 0.5 ? at(-1 - Math.floor(rand() * 3), 11) : at(Math.floor(rand() * 2), 10), status: 'PENDING', completedAt: null, createdById: owner });
      return;
    }
    if (final === 'LOST' && (outcome === 'NOT_INTERESTED' || rand() < 0.4)) {
      lead.lostReason = pick(['Not interested', 'Price too high', 'Unreachable']);
      lead.lostNote = 'Closed after follow-up attempts.';
      stage(lead, 'LOST', day(2), owner, lead.lostNote);
      return;
    }
    // qualify
    const loc = pick(LOCALITIES);
    lead.address = `${10 + Math.floor(rand() * 400)}, ${loc}, ${lead.city}`;
    lead.estimatedBudgetPaise = (lead.requirementKw ?? 3) * 60_000_00;
    stage(lead, 'QUALIFIED', day(1), owner, 'Requirement and budget confirmed');
    if (final === 'QUALIFIED') {
      d.followUps.push({ ...base(day(1)), leadId: lead.id, assigneeId: owner, title: 'Fix site survey appointment', notes: '', dueAt: rand() < 0.4 ? at(-1, 12) : at(-2, 15), status: 'PENDING', completedAt: null, createdById: owner });
      if (rand() < 0.5) addDoc(lead, 'ELECTRICITY_BILL', day(1, 15), owner, 'APPROVED', ID.manager, 'electricity-bill.pdf');
      return;
    }
    if (final === 'NURTURE') {
      stage(lead, 'NURTURE', day(3), owner, 'Customer wants to decide after 2 months');
      d.followUps.push({ ...base(day(3)), leadId: lead.id, assigneeId: owner, title: 'Nurture check-in', notes: '', dueAt: at(-20, 11), status: 'PENDING', completedAt: null, createdById: owner });
      return;
    }
    // survey
    const surveyCompleted = final !== 'SURVEY' || rand() < 0.5;
    d.surveys.push({
      ...base(day(2)), leadId: lead.id, surveyorId: ID.field, appointmentAt: day(3, 10), address: lead.address, roofType: surveyCompleted ? pick(['RCC flat', 'RCC flat', 'Sloped tin sheet']) : '',
      usableAreaSqft: surveyCompleted ? 250 + Math.floor(rand() * 600) : null, shading: surveyCompleted ? pick(['None', 'Low', 'Low', 'Moderate']) : '', monthlyUnits: surveyCompleted ? 250 + Math.floor(rand() * 500) : null,
      billAmountPaise: surveyCompleted ? (2000 + Math.floor(rand() * 4000)) * 100 : null, proposedKw: lead.requirementKw, feasibility: surveyCompleted ? 'FEASIBLE' : null, photosNote: '', notes: surveyCompleted ? 'Roof accessible, south-facing, inverter wall near DB.' : '',
      status: surveyCompleted ? 'COMPLETED' : 'PLANNED', waiveReason: null, completedAt: surveyCompleted ? day(3, 13) : null,
    });
    act(lead.id, 'SURVEY', 'Site survey planned', day(2), owner);
    stage(lead, 'SURVEY', day(2), owner, 'Site visit planned');
    if (surveyCompleted) act(lead.id, 'SURVEY', 'Site survey completed · feasible', day(3, 13), ID.field, { notes: `Proposed ${lead.requirementKw} kW` });
    addDoc(lead, 'ELECTRICITY_BILL', day(2, 16), owner, 'APPROVED', ID.manager, 'electricity-bill.pdf');
    if (surveyCompleted && rand() < 0.6) addDoc(lead, 'ROOFTOP_PHOTOS', day(3, 13), ID.field, 'APPROVED', ID.manager, 'rooftop.png');
    if (final === 'SURVEY') return;
    if (final === 'LOST') {
      const q = mkQuote(lead, day(5), owner, 'REJECTED');
      q.rejectedAt = day(7);
      q.rejectionReason = 'Chose a competitor offer';
      stage(lead, 'QUOTATION_SENT', day(5), owner);
      lead.lostReason = pick(['Chose competitor', 'Price too high', 'Financing not available']);
      lead.lostNote = 'Customer went with another vendor after comparing quotes.';
      stage(lead, 'LOST', day(8), owner, lead.lostNote);
      return;
    }
    const q = mkQuote(lead, day(5), owner, 'SENT', rand() < 0.3 ? 500 : 0);
    stage(lead, 'QUOTATION_SENT', day(5), owner, `${q.quoteNo} v1 sent`);
    if (final === 'QUOTATION_SENT') {
      if (q.validUntil < istDate()) q.status = 'EXPIRED';
      d.followUps.push({ ...base(day(5)), leadId: lead.id, assigneeId: owner, title: 'Quotation follow-up call', notes: '', dueAt: rand() < 0.5 ? at(-1, 16) : at(1, 12), status: 'PENDING', completedAt: null, createdById: owner });
      return;
    }
    if (final === 'NEGOTIATION') {
      stage(lead, 'NEGOTIATION', day(7), owner, 'Customer asking for better price');
      d.followUps.push({ ...base(day(7)), leadId: lead.id, assigneeId: owner, title: 'Negotiation follow-up', notes: '', dueAt: at(-1, 17), status: 'PENDING', completedAt: null, createdById: owner });
      if (q.validUntil < istDate()) q.status = 'EXPIRED';
      return;
    }
    // WON
    const wonAt = day(8, 12);
    q.status = 'ACCEPTED';
    q.acceptedAt = wonAt;
    q.acceptedById = owner;
    q.acceptanceEvidence = 'Signed quotation received (sample)';
    let cust = d.customers.find((c) => c.phone === lead.phone);
    if (!cust) {
      cust = { ...base(wonAt), customerNo: nextNumber(d, 'customer', 'CU', 4), name: lead.fullName, phone: lead.phone, email: lead.email, address: lead.address, city: lead.city, postalCode: lead.postalCode };
      d.customers.push(cust);
    }
    const order: Order = {
      ...base(wonAt), orderNo: nextNumber(d, 'order', 'SO', 4, true), customerId: cust.id, leadId: lead.id, quoteId: q.id, quoteSnapshot: JSON.parse(JSON.stringify(q)), totalPaise: q.totalPaise,
      salesOwnerId: owner, convertedAt: wonAt, status: 'OPEN', projectStatus: 'NOT_SCHEDULED', installerId: null, scheduledDate: null, startedAt: null, installedAt: null, handoverAt: null,
      checklist: { equipment: false, photos: false, testing: false, acknowledgement: false }, installationNotes: '', closedAt: null, cancelledAt: null, cancelReason: null, netMeteringRef: '', subsidyRef: '',
    };
    d.orders.push(order);
    lead.customerId = cust.id;
    lead.wonAt = wonAt;
    stage(lead, 'WON', wonAt, owner, `${q.quoteNo} v1 accepted → order ${order.orderNo}`);
    act(lead.id, 'ORDER', `Order ${order.orderNo} created`, wonAt, owner, { orderId: order.id });
    auditLog('lead.convert', 'Order', order.id, wonAt, owner, { orderNo: order.orderNo, totalPaise: order.totalPaise });
    for (const doc of d.documents) if (doc.leadId === lead.id) doc.orderId = order.id;

    const issueAt = plusH(wonAt, 3);
    const keepDraft = age < 12 && rand() < 0.35;
    const inv: Invoice = {
      ...base(wonAt), invoiceNo: keepDraft ? null : nextNumber(d, 'invoice', d.settings.invoice.prefix, 4, true), orderId: order.id, customerId: cust.id, status: keepDraft ? 'DRAFT' : 'ISSUED',
      items: q.items.map((i) => ({ description: i.description, quantity: i.quantity, unitPricePaise: i.unitPricePaise, lineTotalPaise: i.lineTotalPaise })),
      subtotalPaise: q.subtotalPaise, discountPaise: q.discountPaise, taxablePaise: q.taxablePaise, taxBps: q.taxBps, taxPaise: q.taxPaise, totalPaise: q.totalPaise,
      issuedAt: keepDraft ? null : issueAt, issuedById: keepDraft ? null : ID.finance, dueDate: keepDraft ? null : addDays(istDate(issueAt), d.settings.invoice.paymentTermsDays), voidedAt: null, voidReason: null, replacesInvoiceId: null,
    };
    d.invoices.push(inv);
    if (keepDraft) return;
    act(lead.id, 'INVOICE', `Invoice ${inv.invoiceNo} issued`, issueAt, ID.finance, { orderId: order.id });
    auditLog('invoice.issue', 'Invoice', inv.id, issueAt, ID.finance, { invoiceNo: inv.invoiceNo });

    const pay = (amount: number, when: string, status: Payment['status'], method: Payment['method']) => {
      const p: Payment = {
        ...base(when), paymentNo: nextNumber(d, 'payment', 'PAY', 4, true), invoiceId: inv.id, amountPaise: amount, method, reference: method === 'CASH' ? '' : `${method}-SAMPLE-${String(d.counters.payment).padStart(4, '0')}`,
        paidOn: istDate(when), notes: '', status, idempotencyKey: uid(), proofDocumentId: null, recordedById: ID.finance, confirmedById: status === 'CONFIRMED' ? ID.finance : null, confirmedAt: status === 'CONFIRMED' ? plusH(when, 1) : null,
        rejectedReason: null, reversedById: null, reversedAt: null, reverseReason: null,
      };
      d.payments.push(p);
      act(lead.id, 'PAYMENT', `Payment ${p.paymentNo} recorded · ₹${(amount / 100).toLocaleString('en-IN')}${status === 'CONFIRMED' ? ' (confirmed)' : ' (pending confirmation)'}`, when, ID.finance, { orderId: order.id });
      if (status === 'CONFIRMED') auditLog('payment.confirm', 'Payment', p.id, plusH(when, 1), ID.finance, { amountPaise: amount });
    };
    const advance = Math.round((q.totalPaise * 0.3) / 10000) * 10000;
    const advAge = Math.max(age - 9, 0);
    pay(advance, at(advAge, 14), age < 11 ? 'PENDING' : 'CONFIRMED', pick(['UPI', 'BANK', 'CHEQUE']));
    if (age >= 22) {
      order.installerId = ID.field;
      order.scheduledDate = istDate(day(14));
      order.projectStatus = 'SCHEDULED';
      act(lead.id, 'INSTALLATION', 'Installation: Scheduled', day(12), ID.manager, { orderId: order.id });
    }
    if (age >= 32) {
      order.projectStatus = 'INSTALLED';
      order.startedAt = day(14, 9);
      order.installedAt = day(16, 17);
      order.checklist = { equipment: true, photos: true, testing: true, acknowledgement: false };
      act(lead.id, 'INSTALLATION', 'Installation: Installed', day(16, 17), ID.field, { orderId: order.id });
    }
    if (age >= 42) {
      order.projectStatus = 'HANDOVER_COMPLETE';
      order.handoverAt = day(18, 12);
      order.checklist.acknowledgement = true;
      act(lead.id, 'INSTALLATION', 'Installation: Handover complete', day(18, 12), ID.field, { orderId: order.id });
      addDoc(lead, 'INSTALLATION_CERTIFICATE', day(18, 13), ID.field, 'APPROVED', ID.manager, 'completion-certificate.pdf', order.id);
      pay(q.totalPaise - advance, day(19, 15), 'CONFIRMED', 'BANK');
      order.status = 'CLOSED';
      order.closedAt = day(19, 16);
      const start = istDate(order.handoverAt);
      d.warranties.push({ ...base(order.closedAt), orderId: order.id, startDate: start, endDate: `${Number(start.slice(0, 4)) + d.settings.warrantyYears}${start.slice(4)}`, equipment: q.items.filter((i) => i.kind === 'PANEL' || i.kind === 'INVERTER').map((i) => `${i.description} × ${i.quantity}`) });
      act(lead.id, 'ORDER', `Order ${order.orderNo} closed — fully paid and handed over`, order.closedAt, null, { orderId: order.id });
    }
  };

  // Historical enquiry flow over the last 95 days: a few a day, quieter on Sundays,
  // busier during the last fortnight's ad campaign. Today only counts hours already past.
  for (let age = 95; age >= 0; age--) {
    const ymd = istDate(new Date(nowMs - age * 86400000));
    const sunday = new Date(`${ymd}T00:00:00Z`).getUTCDay() === 0;
    let n = sunday ? Math.floor(rand() * 3) : 2 + Math.floor(rand() * 4) + (age <= 14 ? Math.floor(rand() * 3) : 0);
    const lastHour = age === 0 ? istHourNow - 1 : 19;
    if (lastHour < 9) n = 0;
    else if (age === 0) n = Math.round((n * (lastHour - 9)) / 10);
    const hours = Array.from({ length: n }, () => 9 + Math.floor(rand() * (lastHour - 9 + 1))).sort((a, b) => a - b);
    for (const hour of hours) {
      const lead = makeLead(age, { hour });
      progress(lead, finalFor(age), age);
    }
  }
  // Same-day demo context
  const repeat = d.leads.find((l) => l.stage === 'QUALIFIED' && l.source === 'META');
  if (repeat) {
    const when = at(3, 18);
    d.touchpoints.push({ id: uid(), leadId: repeat.id, source: 'GOOGLE', campaign: 'Search: rooftop solar Lucknow', eventId: null, isOriginal: false, receivedAt: when });
    act(repeat.id, 'SOURCE', 'Repeat enquiry via Google Ads', when, null, { notes: 'Duplicate matched on phone. Original source (Meta Ads), owner and stage preserved.' });
  }
  // SLA breaches: two leads assigned to Rohit yesterday, never contacted
  makeLead(1, { source: 'GOOGLE', owner: ID.rohit, hour: 10, kw: 5 });
  makeLead(1, { source: 'META', owner: ID.rohit, hour: 12, kw: 3 });
  // Unassigned lead (arrived while auto-assignment could not place it)
  const unassigned = makeLead(0, { source: 'JUSTDIAL', owner: null, hour: 9, kw: 3 });
  d.notifications.push({ id: uid(), recipientId: ID.manager, type: 'LEAD_UNASSIGNED', title: `Unassigned lead: ${unassigned.fullName}`, body: `${unassigned.leadNo} needs manual assignment.`, link: `/leads/${unassigned.id}`, dedupKey: `unassigned:${unassigned.id}`, readAt: null, createdAt: unassigned.createdAt });
  // Quote awaiting discount approval (12% > 10% threshold)
  const approvalLead = d.leads.find((l) => l.stage === 'SURVEY' && l.ownerId === ID.neha) ?? d.leads.find((l) => l.stage === 'SURVEY');
  if (approvalLead) {
    const q = mkQuote(approvalLead, at(0, 9, 40), approvalLead.ownerId!, 'PENDING_APPROVAL', 1200);
    q.sentAt = null;
    act(approvalLead.id, 'QUOTATION', `${q.quoteNo} v1: submitted for manager approval`, at(0, 9, 41), approvalLead.ownerId, { notes: 'Discount 12% exceeds the 10% threshold' });
    d.notifications.push({ id: uid(), recipientId: ID.manager, type: 'QUOTE_APPROVAL', title: `Discount approval needed: ${q.quoteNo}`, body: `${approvalLead.fullName} · 12% discount`, link: `/quotations/${q.id}`, dedupKey: null, readAt: null, createdAt: at(0, 9, 41) });
  }
  // Document waiting for review
  // A qualified lead whose bill is still awaiting review (blocks conversion until approved).
  const reviewLead = d.leads.find((l) => l.stage === 'QUALIFIED' && l.ownerId && !d.documents.some((x) => x.leadId === l.id)) ?? d.leads.find((l) => l.stage === 'QUALIFIED' && l.ownerId);
  if (reviewLead) {
    d.documents = d.documents.filter((x) => x.leadId !== reviewLead.id);
    d.activities = d.activities.filter((a) => !(a.leadId === reviewLead.id && a.type === 'DOCUMENT'));
  }
  if (reviewLead) {
    addDoc(reviewLead, 'ELECTRICITY_BILL', at(0, 10, 5), reviewLead.ownerId!, 'PENDING_REVIEW', null, 'bill-november.pdf');
    d.notifications.push({ id: uid(), recipientId: ID.manager, type: 'DOC_REVIEW', title: 'Document to review: Electricity bill', body: `${reviewLead.fullName} · ${reviewLead.leadNo}`, link: `/leads/${reviewLead.id}?tab=documents`, dedupKey: null, readAt: null, createdAt: at(0, 10, 6) });
  }
  // Review-queue ingestion event (invalid phone)
  d.ingestionEvents.push({
    ...base(at(0, 8, 30)), source: 'META', externalEventId: 'meta-hist-invalid-1', correlationId: uid(), status: 'NEEDS_REVIEW', leadId: null,
    normalized: null, originalInput: { fullName: 'Ravi Sample-Test', phone: '98765', city: 'Lucknow', campaign: 'Rooftop demo — Diwali' },
    errorCode: 'INVALID_CONTACT', errorMessage: 'Phone "98765" is not a valid Indian mobile number; A valid phone or email is required', candidateLeadIds: [], reviewState: 'OPEN', reviewNote: null,
    deliveryCount: 1, attempts: 1, nextRetryAt: null, processedAt: at(0, 8, 30), assignedEmployeeId: null, assignmentStatus: 'NOT_APPLICABLE',
  });
  // Fill in normalized payloads for the invalid event so the review form has data
  const inv = d.ingestionEvents[d.ingestionEvents.length - 1];
  inv.normalized = { source: 'META', externalEventId: inv.externalEventId, externalLeadId: null, campaign: 'Rooftop demo — Diwali', adGroup: null, receivedAt: inv.createdAt, fullName: 'Ravi Sample-Test', phone: null, email: null, city: 'Lucknow', postalCode: '', systemInterestKw: 3, message: '', consentStatus: 'GRANTED', rawPayloadRef: null };

  // Round-robin cursor: next auto-assignment goes to Amit (S101) → Neha → Rohit (Sameer is on leave)
  d.assignmentPolicy.cursorEmployeeCode = 'S103';
  d.counters.testPhone = 0;

  // A few welcome notifications
  for (const u of d.users)
    d.notifications.push({ id: uid(), recipientId: u.id, type: 'WELCOME', title: 'Welcome to the Solar CRM demo', body: 'All records are fictional sample data. External actions are simulated.', link: '/', dedupKey: 'welcome', readAt: null, createdAt: at(0, 8, 0) });

  for (const l of d.leads) if (!l.updatedAt || l.updatedAt < l.createdAt) l.updatedAt = l.createdAt;
  return d;
}

// CLI: npm run seed  → wipes data dir and writes a fresh demo dataset
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  fs.rmSync(config.uploadDir, { recursive: true, force: true });
  fs.rmSync(config.pdfDir, { recursive: true, force: true });
  const fresh = buildSeedDb();
  replaceDb(fresh);
  console.log(`Seeded demo dataset → ${config.dbFile}`);
  console.log(`  ${fresh.users.length} users · ${fresh.leads.length} leads · ${fresh.orders.length} orders · ${fresh.payments.length} payments`);
  const no = (id?: string) => fresh.leads.find((l) => l.id === id)?.leadNo ?? '—';
  const fresh0 = fresh.leads.filter((l) => l.stage === 'NEW');
  console.log(`  Demo scenarios: unassigned ${fresh0.filter((l) => !l.ownerId).map((l) => l.leadNo).join(', ')} · SLA overdue ${fresh0.filter((l) => l.ownerId).map((l) => l.leadNo).join(', ')} · bill to review ${no(fresh.documents.find((x) => x.status === 'PENDING_REVIEW')?.leadId)}`);
  console.log('  Sign in with any @solaros.example account, password Demo@123');
}
