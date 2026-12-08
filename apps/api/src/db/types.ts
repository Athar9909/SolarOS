import type {
  CallOutcome,
  DocCategory,
  DocStatus,
  FollowUpStatus,
  InvoiceStatus,
  LeadSource,
  LeadStage,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PermissionMap,
  ProjectStatus,
  QuoteItemKind,
  QuoteStatus,
  SurveyStatus,
} from '@solar/shared';

// All timestamps are ISO-8601 UTC strings. All money is integer paise.

export interface Base {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface Company {
  id: string;
  name: string;
  legalName: string;
  address: string;
  phone: string;
  email: string;
  gstin: string;
  timezone: string;
}

export interface Settings {
  assignment: {
    enabled: boolean;
    strategy: 'ROUND_ROBIN' | 'LEAST_OPEN';
    defaultCapacity: number;
    territoryEnabled: boolean;
  };
  sla: {
    firstContactMinutes: number;
    businessStartHour: number; // IST
    businessEndHour: number; // IST
    workDays: number[]; // 0=Sun .. 6=Sat (IST)
    escalationUserIds: string[];
  };
  quotation: {
    discountApprovalThresholdBps: number;
    defaultTaxBps: number;
    validityDays: number;
    defaultTerms: string;
  };
  invoice: {
    autoIssueOnConversion: boolean;
    paymentTermsDays: number;
    prefix: string;
  };
  documents: {
    requiredForOrder: DocCategory[];
    requiredForClosure: DocCategory[];
    maxSizeMb: number;
  };
  pricing: { id: string; kind: QuoteItemKind; description: string; unitPricePaise: number }[];
  packages: { id: string; name: string; capacityKw: number; items: { catalogId: string; quantity: number }[] }[];
  warrantyYears: number;
}

export interface Branch extends Base {
  name: string;
  code: string;
  address: string;
  cities: string[];
}

export interface Role extends Base {
  key: string;
  name: string;
  description: string;
  system: boolean;
  receivesLeads: boolean;
  permissions: PermissionMap;
  documentCategories: DocCategory[] | 'ALL';
}

export interface User extends Base {
  name: string;
  email: string;
  passwordHash: string;
  roleId: string;
  phone: string;
  employeeCode: string;
  department: string;
  managerId: string | null;
  teamId: string | null;
  branchId: string | null;
  territory: string;
  active: boolean;
  acceptingLeads: boolean;
  capacity: number | null;
  monthlyTargetPaise: number;
  joiningDate: string;
}

export interface Team extends Base {
  name: string;
  managerId: string | null;
  branchId: string | null;
  description: string;
}

export interface Session {
  id: string;
  tokenHash: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
}

export interface Lead extends Base {
  leadNo: string;
  source: LeadSource;
  campaign: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  city: string;
  postalCode: string;
  address: string;
  systemInterestKw: number | null;
  message: string;
  consentStatus: 'GRANTED' | 'UNKNOWN' | 'DENIED';
  stage: LeadStage;
  /** Highest pipeline rank reached (NEW=0 … WON=6); used for funnel reports after a lead is lost. */
  furthestRank: number;
  ownerId: string | null;
  branchId: string | null;
  assignedAt: string | null;
  firstContactAt: string | null;
  requirementKw: number | null;
  estimatedBudgetPaise: number | null;
  lostReason: string | null;
  lostNote: string | null;
  needsRedistribution: boolean;
  surveyWaived: boolean;
  customerId: string | null;
  parentLeadId: string | null;
  wonAt: string | null;
  createdById: string | null;
  version: number;
}

export type IngestionStatus = 'RECEIVED' | 'PROCESSED' | 'DUPLICATE' | 'NEEDS_REVIEW' | 'FAILED';
export interface NormalizedLeadEvent {
  source: LeadSource;
  externalEventId: string;
  externalLeadId: string | null;
  campaign: string;
  adGroup: string | null;
  receivedAt: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  city: string;
  postalCode: string;
  systemInterestKw: number | null;
  message: string;
  consentStatus: 'GRANTED' | 'UNKNOWN' | 'DENIED';
  rawPayloadRef: string | null;
}
export interface IngestionEvent extends Base {
  source: LeadSource;
  externalEventId: string;
  correlationId: string;
  status: IngestionStatus;
  leadId: string | null;
  normalized: NormalizedLeadEvent | null;
  originalInput: Record<string, unknown>;
  errorCode: string | null;
  errorMessage: string | null;
  candidateLeadIds: string[];
  reviewState: 'OPEN' | 'RESOLVED' | 'DISMISSED' | null;
  reviewNote: string | null;
  deliveryCount: number;
  attempts: number;
  nextRetryAt: string | null;
  processedAt: string | null;
  assignedEmployeeId: string | null;
  assignmentStatus: 'ASSIGNED' | 'UNASSIGNED' | 'NOT_APPLICABLE' | null;
}

export interface IntegrationConfig {
  source: string;
  enabled: boolean;
  simulateOutage: boolean;
  mode: 'SIMULATED';
  description: string;
}

export interface LeadTouchpoint {
  id: string;
  leadId: string;
  source: LeadSource;
  campaign: string;
  eventId: string | null;
  isOriginal: boolean;
  receivedAt: string;
}

export interface AssignmentPolicy {
  cursorEmployeeCode: string | null;
}
export interface AssignmentHistory {
  id: string;
  leadId: string;
  fromUserId: string | null;
  toUserId: string | null;
  mode: 'AUTO' | 'MANUAL';
  reason: string;
  actorId: string | null;
  assignedAt: string;
}

export type ActivityType =
  | 'CALL'
  | 'NOTE'
  | 'STAGE_CHANGE'
  | 'ASSIGNMENT'
  | 'SOURCE'
  | 'FOLLOW_UP'
  | 'SURVEY'
  | 'DOCUMENT'
  | 'QUOTATION'
  | 'ORDER'
  | 'INVOICE'
  | 'PAYMENT'
  | 'INSTALLATION'
  | 'SYSTEM';
export interface Activity {
  id: string;
  leadId: string | null;
  orderId: string | null;
  actorId: string | null;
  type: ActivityType;
  title: string;
  notes: string;
  outcome: CallOutcome | null;
  durationSec: number | null;
  at: string;
  createdAt: string;
}

export interface FollowUp extends Base {
  leadId: string;
  assigneeId: string | null;
  title: string;
  notes: string;
  dueAt: string;
  status: FollowUpStatus;
  completedAt: string | null;
  createdById: string | null;
}

export interface Notification {
  id: string;
  recipientId: string;
  type: string;
  title: string;
  body: string;
  link: string;
  dedupKey: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface Customer extends Base {
  customerNo: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string;
  city: string;
  postalCode: string;
}

export interface Survey extends Base {
  leadId: string;
  surveyorId: string | null;
  appointmentAt: string | null;
  address: string;
  roofType: string;
  usableAreaSqft: number | null;
  shading: string;
  monthlyUnits: number | null;
  billAmountPaise: number | null;
  proposedKw: number | null;
  feasibility: string | null;
  photosNote: string;
  notes: string;
  status: SurveyStatus;
  waiveReason: string | null;
  completedAt: string | null;
}

export interface DocumentVersion {
  version: number;
  fileKey: string;
  originalName: string;
  mime: string;
  size: number;
  uploaderId: string;
  uploadedAt: string;
  status: DocStatus;
  reviewerId: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}
export interface Document extends Base {
  leadId: string;
  orderId: string | null;
  category: DocCategory;
  status: DocStatus;
  currentVersion: number;
  versions: DocumentVersion[];
}

export interface QuoteItem {
  id: string;
  kind: QuoteItemKind;
  description: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}
export interface Quotation extends Base {
  quoteNo: string;
  leadId: string;
  version: number;
  previousVersionId: string | null;
  supersededById: string | null;
  status: QuoteStatus;
  customerName: string;
  address: string;
  capacityKw: number;
  items: QuoteItem[];
  discountBps: number;
  taxBps: number;
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxPaise: number;
  totalPaise: number;
  validUntil: string;
  notes: string;
  terms: string;
  estInstallDate: string | null;
  requiresApproval: boolean;
  submittedAt: string | null;
  approvedById: string | null;
  approvedAt: string | null;
  approvalNote: string | null;
  sentAt: string | null;
  acceptedAt: string | null;
  acceptedById: string | null;
  acceptanceEvidence: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  createdById: string;
}

export interface Order extends Base {
  orderNo: string;
  customerId: string;
  leadId: string;
  quoteId: string;
  quoteSnapshot: Quotation;
  totalPaise: number;
  salesOwnerId: string | null;
  convertedAt: string;
  status: OrderStatus;
  projectStatus: ProjectStatus;
  installerId: string | null;
  scheduledDate: string | null;
  startedAt: string | null;
  installedAt: string | null;
  handoverAt: string | null;
  checklist: { equipment: boolean; photos: boolean; testing: boolean; acknowledgement: boolean };
  installationNotes: string;
  closedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  netMeteringRef: string;
  subsidyRef: string;
}

export interface InvoiceItem {
  description: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
}
export interface Invoice extends Base {
  invoiceNo: string | null;
  orderId: string;
  customerId: string;
  status: InvoiceStatus;
  items: InvoiceItem[];
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxBps: number;
  taxPaise: number;
  totalPaise: number;
  issuedAt: string | null;
  issuedById: string | null;
  dueDate: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  replacesInvoiceId: string | null;
}

export interface Payment extends Base {
  paymentNo: string;
  invoiceId: string;
  amountPaise: number;
  method: PaymentMethod;
  reference: string;
  paidOn: string; // effective date (YYYY-MM-DD, IST)
  notes: string;
  status: PaymentStatus;
  idempotencyKey: string;
  proofDocumentId: string | null;
  recordedById: string;
  confirmedById: string | null;
  confirmedAt: string | null;
  rejectedReason: string | null;
  reversedById: string | null;
  reversedAt: string | null;
  reverseReason: string | null;
}

export interface Warranty extends Base {
  orderId: string;
  startDate: string;
  endDate: string;
  equipment: string[];
}

export interface AuditLog {
  id: string;
  at: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  outcome: 'SUCCESS' | 'DENIED';
  before: unknown;
  after: unknown;
  requestId: string | null;
  note: string;
}

export interface OutboxEvent {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  status: 'PENDING' | 'DELIVERED';
  createdAt: string;
  deliveredAt: string | null;
}

export interface DB {
  meta: { schemaVersion: number; seededAt: string; demo: boolean };
  counters: Record<string, number>;
  company: Company;
  settings: Settings;
  branches: Branch[];
  roles: Role[];
  users: User[];
  teams: Team[];
  sessions: Session[];
  integrations: IntegrationConfig[];
  ingestionEvents: IngestionEvent[];
  leads: Lead[];
  touchpoints: LeadTouchpoint[];
  assignmentPolicy: AssignmentPolicy;
  assignmentHistory: AssignmentHistory[];
  activities: Activity[];
  followUps: FollowUp[];
  notifications: Notification[];
  customers: Customer[];
  surveys: Survey[];
  documents: Document[];
  quotations: Quotation[];
  orders: Order[];
  invoices: Invoice[];
  payments: Payment[];
  warranties: Warranty[];
  auditLogs: AuditLog[];
  outbox: OutboxEvent[];
}
