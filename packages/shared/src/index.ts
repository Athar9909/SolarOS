// Shared domain vocabulary, permission catalogue and money helpers.
// Used by both the API (source of truth) and the web app (labels / previews).

// ---------- Lead sources ----------
export const LEAD_SOURCES = ['META', 'GOOGLE', 'JUSTDIAL', 'MANUAL', 'CSV'] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];
export const INTEGRATION_SOURCES = ['META', 'GOOGLE', 'JUSTDIAL', 'MANUAL'] as const;
export type IntegrationSource = (typeof INTEGRATION_SOURCES)[number];
export const SOURCE_LABELS: Record<LeadSource, string> = {
  META: 'Meta Ads',
  GOOGLE: 'Google Ads',
  JUSTDIAL: 'Justdial',
  MANUAL: 'Manual',
  CSV: 'CSV Import',
};

// ---------- Lead stages ----------
export const LEAD_STAGES = [
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'SURVEY',
  'QUOTATION_SENT',
  'NEGOTIATION',
  'WON',
  'LOST',
  'NURTURE',
] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];
export const STAGE_LABELS: Record<LeadStage, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  QUALIFIED: 'Qualified',
  SURVEY: 'Site survey',
  QUOTATION_SENT: 'Quotation sent',
  NEGOTIATION: 'Negotiation',
  WON: 'Won',
  LOST: 'Lost',
  NURTURE: 'Nurture',
};
export const OPEN_STAGES: LeadStage[] = ['NEW', 'CONTACTED', 'QUALIFIED', 'SURVEY', 'QUOTATION_SENT', 'NEGOTIATION', 'NURTURE'];

/** Normal (non-correction) stage transitions. WON is only reachable through conversion. */
export const STAGE_TRANSITIONS: Record<LeadStage, LeadStage[]> = {
  NEW: ['CONTACTED', 'LOST', 'NURTURE'],
  CONTACTED: ['QUALIFIED', 'LOST', 'NURTURE'],
  QUALIFIED: ['SURVEY', 'LOST', 'NURTURE'],
  SURVEY: ['QUOTATION_SENT', 'LOST', 'NURTURE'],
  QUOTATION_SENT: ['NEGOTIATION', 'LOST', 'NURTURE'],
  NEGOTIATION: ['QUOTATION_SENT', 'LOST', 'NURTURE'],
  NURTURE: ['CONTACTED', 'QUALIFIED', 'LOST'],
  LOST: [],
  WON: [],
};

export const LOST_REASONS = [
  'Price too high',
  'Chose competitor',
  'Roof not feasible',
  'Not interested',
  'Unreachable',
  'Financing not available',
  'Duplicate / invalid',
  'Other',
] as const;

// ---------- Activities ----------
export const CALL_OUTCOMES = ['CONNECTED', 'NO_ANSWER', 'BUSY', 'WRONG_NUMBER', 'CALLBACK_REQUESTED', 'NOT_INTERESTED'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const CALL_OUTCOME_LABELS: Record<CallOutcome, string> = {
  CONNECTED: 'Connected',
  NO_ANSWER: 'No answer',
  BUSY: 'Busy',
  WRONG_NUMBER: 'Wrong number',
  CALLBACK_REQUESTED: 'Callback requested',
  NOT_INTERESTED: 'Not interested',
};
/** Outcomes that count as a real conversation and move NEW -> CONTACTED. */
export const CONTACT_OUTCOMES: CallOutcome[] = ['CONNECTED', 'CALLBACK_REQUESTED', 'NOT_INTERESTED'];

export const FOLLOWUP_STATUSES = ['PENDING', 'COMPLETED', 'CANCELLED'] as const;
export type FollowUpStatus = (typeof FOLLOWUP_STATUSES)[number];

// ---------- Survey ----------
export const SURVEY_STATUSES = ['PLANNED', 'COMPLETED', 'WAIVED'] as const;
export type SurveyStatus = (typeof SURVEY_STATUSES)[number];
export const ROOF_TYPES = ['RCC flat', 'Sloped tin sheet', 'Asbestos', 'Tiled', 'Ground mount'] as const;
export const SHADING_LEVELS = ['None', 'Low', 'Moderate', 'High'] as const;
export const FEASIBILITY = ['FEASIBLE', 'FEASIBLE_WITH_CHANGES', 'NOT_FEASIBLE'] as const;

// ---------- Documents ----------
export const DOC_CATEGORIES = [
  'ELECTRICITY_BILL',
  'CUSTOMER_ID',
  'ADDRESS_PROOF',
  'ROOFTOP_PHOTOS',
  'SIGNED_QUOTATION',
  'PAYMENT_PROOF',
  'INSTALLATION_CERTIFICATE',
  'OTHER',
] as const;
export type DocCategory = (typeof DOC_CATEGORIES)[number];
export const DOC_CATEGORY_LABELS: Record<DocCategory, string> = {
  ELECTRICITY_BILL: 'Electricity bill',
  CUSTOMER_ID: 'Customer ID',
  ADDRESS_PROOF: 'Address proof',
  ROOFTOP_PHOTOS: 'Rooftop photos',
  SIGNED_QUOTATION: 'Signed quotation / agreement',
  PAYMENT_PROOF: 'Payment proof',
  INSTALLATION_CERTIFICATE: 'Installation completion certificate',
  OTHER: 'Other',
};
export const DOC_STATUSES = ['PENDING_REVIEW', 'APPROVED', 'REJECTED'] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];
export const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png'] as const;

// ---------- Quotations / orders / invoices / payments ----------
export const QUOTE_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
export const QUOTE_ITEM_KINDS = ['PANEL', 'INVERTER', 'MOUNTING', 'LABOUR', 'OPTIONAL'] as const;
export type QuoteItemKind = (typeof QUOTE_ITEM_KINDS)[number];

export const PROJECT_STATUSES = ['NOT_SCHEDULED', 'SCHEDULED', 'IN_PROGRESS', 'INSTALLED', 'HANDOVER_COMPLETE'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  NOT_SCHEDULED: 'Not scheduled',
  SCHEDULED: 'Scheduled',
  IN_PROGRESS: 'In progress',
  INSTALLED: 'Installed',
  HANDOVER_COMPLETE: 'Handover complete',
};
export const ORDER_STATUSES = ['OPEN', 'CLOSED', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const INVOICE_STATUSES = ['DRAFT', 'ISSUED', 'VOID'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const PAYMENT_METHODS = ['CASH', 'BANK', 'UPI', 'CHEQUE'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_STATUSES = ['PENDING', 'CONFIRMED', 'REJECTED', 'REVERSED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export type SettlementStatus = 'UNPAID' | 'PARTIAL' | 'PAID';

// ---------- RBAC ----------
export const SCOPES = ['none', 'own', 'assigned', 'linked', 'team', 'all'] as const;
export type Scope = (typeof SCOPES)[number];
export const SCOPE_LABELS: Record<Scope, string> = {
  none: 'No access',
  own: 'Own / assigned leads',
  assigned: 'Assigned tasks only',
  linked: 'Linked to orders',
  team: 'Team',
  all: 'All',
};

export interface ResourceDef {
  key: string;
  label: string;
  actions: string[];
}
export const RESOURCES: ResourceDef[] = [
  { key: 'users', label: 'Employees & users', actions: ['read', 'create', 'update'] },
  { key: 'roles', label: 'Roles & permissions', actions: ['read', 'manage'] },
  { key: 'settings', label: 'Settings', actions: ['read', 'update'] },
  { key: 'leads', label: 'Leads', actions: ['read', 'create', 'update', 'assign', 'export', 'delete'] },
  { key: 'activities', label: 'Call notes & follow-ups', actions: ['read', 'create'] },
  { key: 'surveys', label: 'Site surveys', actions: ['read', 'create', 'update', 'waive'] },
  { key: 'documents', label: 'Customer documents', actions: ['read', 'upload', 'review'] },
  { key: 'quotations', label: 'Quotations', actions: ['read', 'create', 'approve', 'send', 'accept'] },
  { key: 'orders', label: 'Orders & installation', actions: ['read', 'update', 'cancel'] },
  { key: 'invoices', label: 'Invoices', actions: ['read', 'issue', 'void'] },
  { key: 'payments', label: 'Payments', actions: ['read', 'record', 'confirm', 'reverse'] },
  { key: 'reports', label: 'Reports', actions: ['read', 'export'] },
  { key: 'integrations', label: 'Integrations', actions: ['read', 'simulate', 'review'] },
  { key: 'audit', label: 'Audit logs', actions: ['read'] },
];
export type PermissionMap = Record<string, Scope>; // key: "resource.action"

// ---------- Money (integer paise) ----------
export interface QuoteLineInput {
  kind: QuoteItemKind;
  description: string;
  quantity: number;
  unitPricePaise: number;
}
export interface QuoteTotals {
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxPaise: number;
  totalPaise: number;
}
/**
 * Rounding rule (documented in README): every derived amount is rounded half-up to the nearest paise,
 * line by line first, then discount on subtotal, then tax on the taxable base.
 * Percentages are passed in basis points (1% = 100 bps) to avoid float drift.
 */
export function computeQuoteTotals(items: QuoteLineInput[], discountBps: number, taxBps: number): QuoteTotals & { lines: number[] } {
  const lines = items.map((i) => Math.round(i.quantity * i.unitPricePaise));
  const subtotalPaise = lines.reduce((a, b) => a + b, 0);
  const discountPaise = Math.round((subtotalPaise * discountBps) / 10000);
  const taxablePaise = subtotalPaise - discountPaise;
  const taxPaise = Math.round((taxablePaise * taxBps) / 10000);
  return { lines, subtotalPaise, discountPaise, taxablePaise, taxPaise, totalPaise: taxablePaise + taxPaise };
}

const inrFmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inrFmt0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export function formatINR(paise: number | null | undefined, opts: { whole?: boolean } = {}): string {
  const v = (paise ?? 0) / 100;
  return opts.whole ? inrFmt0.format(v) : inrFmt.format(v);
}
export function formatINRCompact(paise: number): string {
  const r = paise / 100;
  if (Math.abs(r) >= 1e7) return `₹${(r / 1e7).toFixed(2)} Cr`;
  if (Math.abs(r) >= 1e5) return `₹${(r / 1e5).toFixed(2)} L`;
  return inrFmt0.format(r);
}
export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}
export function bpsToPct(bps: number): number {
  return bps / 100;
}

export const TIMEZONE = 'Asia/Kolkata';
