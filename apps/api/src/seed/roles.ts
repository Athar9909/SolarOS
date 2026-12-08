import { RESOURCES, type DocCategory, type PermissionMap, type Scope } from '@solar/shared';

interface RoleDef {
  key: string;
  name: string;
  description: string;
  receivesLeads: boolean;
  documentCategories: DocCategory[] | 'ALL';
  permissions: PermissionMap;
}

const all = (): PermissionMap => Object.fromEntries(RESOURCES.flatMap((r) => r.actions.map((a) => [`${r.key}.${a}`, 'all' as Scope])));

const grant = (spec: Record<string, Scope>): PermissionMap => spec;

/** Default role matrix (spec §9). Scopes: all / team / own / assigned / linked. Anything absent = denied. */
export const DEFAULT_ROLES: RoleDef[] = [
  {
    key: 'ADMIN',
    name: 'Administrator',
    description: 'Owner / admin — full access to every module and setting',
    receivesLeads: false,
    documentCategories: 'ALL' as const,
    permissions: all(),
  },
  {
    key: 'MANAGER',
    name: 'Sales Manager',
    description: 'Team visibility, assignment, approvals and document review',
    receivesLeads: false,
    documentCategories: 'ALL' as const,
    permissions: grant({
      'users.read': 'team', 'users.update': 'team', 'roles.read': 'all', 'settings.read': 'all',
      'leads.read': 'team', 'leads.create': 'team', 'leads.update': 'team', 'leads.assign': 'team', 'leads.export': 'team', 'leads.delete': 'team',
      'activities.read': 'team', 'activities.create': 'team',
      'surveys.read': 'team', 'surveys.create': 'team', 'surveys.update': 'team', 'surveys.waive': 'team',
      'documents.read': 'team', 'documents.upload': 'team', 'documents.review': 'team',
      'quotations.read': 'team', 'quotations.create': 'team', 'quotations.approve': 'team', 'quotations.send': 'team', 'quotations.accept': 'team',
      'orders.read': 'team', 'orders.update': 'team', 'orders.cancel': 'team',
      'invoices.read': 'team', 'payments.read': 'team',
      'reports.read': 'team', 'reports.export': 'team',
      'integrations.read': 'all', 'integrations.simulate': 'all', 'integrations.review': 'all',
      'audit.read': 'team',
    }),
  },
  {
    key: 'SALES',
    name: 'Sales Executive',
    description: 'Works assigned leads: calls, follow-ups, documents and quotations',
    receivesLeads: true,
    documentCategories: 'ALL' as const,
    permissions: grant({
      'users.read': 'own',
      'leads.read': 'own', 'leads.create': 'own', 'leads.update': 'own', 'leads.export': 'own',
      'activities.read': 'own', 'activities.create': 'own',
      'surveys.read': 'own', 'surveys.create': 'own',
      'documents.read': 'own', 'documents.upload': 'own',
      'quotations.read': 'own', 'quotations.create': 'own', 'quotations.send': 'own', 'quotations.accept': 'own',
      'orders.read': 'own', 'invoices.read': 'own', 'payments.read': 'own',
      'reports.read': 'own', 'reports.export': 'own',
    }),
  },
  {
    key: 'FIELD',
    name: 'Survey / Installer',
    description: 'Site surveys and installations assigned to them only',
    receivesLeads: false,
    documentCategories: ['ROOFTOP_PHOTOS', 'ELECTRICITY_BILL', 'INSTALLATION_CERTIFICATE', 'OTHER'],
    permissions: grant({
      'users.read': 'own',
      'leads.read': 'assigned',
      'surveys.read': 'assigned', 'surveys.update': 'assigned',
      'documents.read': 'assigned', 'documents.upload': 'assigned',
      'quotations.read': 'assigned',
      'orders.read': 'assigned', 'orders.update': 'assigned',
      'reports.read': 'assigned',
    }),
  },
  {
    key: 'FINANCE',
    name: 'Finance / Accounts',
    description: 'Invoices, payment confirmation and financial reports',
    receivesLeads: false,
    documentCategories: ['PAYMENT_PROOF', 'SIGNED_QUOTATION', 'CUSTOMER_ID', 'INSTALLATION_CERTIFICATE'],
    permissions: grant({
      'users.read': 'own',
      'leads.read': 'linked',
      'documents.read': 'linked', 'documents.upload': 'linked', 'documents.review': 'linked',
      'quotations.read': 'linked',
      'orders.read': 'linked',
      'invoices.read': 'all', 'invoices.issue': 'all', 'invoices.void': 'all',
      'payments.read': 'all', 'payments.record': 'all', 'payments.confirm': 'all', 'payments.reverse': 'all',
      'reports.read': 'all', 'reports.export': 'all',
    }),
  },
];
