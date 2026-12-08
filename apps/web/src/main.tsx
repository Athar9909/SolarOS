import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './index.css';
import { Layout } from './components/Layout';
import { ErrorBox, Loading } from './components/ui';
import { AuthProvider, ToastProvider, useAuth } from './lib/app';
import { installViewportGestures } from './lib/gestures';

const LoginPage = lazy(() => import('./pages/Login').then((m) => ({ default: m.LoginPage })));
const OverviewPage = lazy(() => import('./pages/Overview').then((m) => ({ default: m.OverviewPage })));
const LeadsPage = lazy(() => import('./pages/Leads').then((m) => ({ default: m.LeadsPage })));
const LeadDetailPage = lazy(() => import('./pages/LeadDetail').then((m) => ({ default: m.LeadDetailPage })));
const FollowUpsPage = lazy(() => import('./pages/FollowUps').then((m) => ({ default: m.FollowUpsPage })));
const CustomersPage = lazy(() => import('./pages/Customers').then((m) => ({ default: m.CustomersPage })));
const CustomerDetailPage = lazy(() => import('./pages/Customers').then((m) => ({ default: m.CustomerDetailPage })));
const EmployeesPage = lazy(() => import('./pages/Employees').then((m) => ({ default: m.EmployeesPage })));
const TeamsPage = lazy(() => import('./pages/Employees').then((m) => ({ default: m.TeamsPage })));
const SurveysPage = lazy(() => import('./pages/Surveys').then((m) => ({ default: m.SurveysPage })));
const QuotationsPage = lazy(() => import('./pages/Quotations').then((m) => ({ default: m.QuotationsPage })));
const QuoteDetailPage = lazy(() => import('./pages/Quotations').then((m) => ({ default: m.QuoteDetailPage })));
const QuoteBuilderPage = lazy(() => import('./pages/Quotations').then((m) => ({ default: m.QuoteBuilderPage })));
const OrdersPage = lazy(() => import('./pages/Orders').then((m) => ({ default: m.OrdersPage })));
const OrderDetailPage = lazy(() => import('./pages/Orders').then((m) => ({ default: m.OrderDetailPage })));
const InvoicesPage = lazy(() => import('./pages/Finance').then((m) => ({ default: m.InvoicesPage })));
const InvoiceDetailPage = lazy(() => import('./pages/Finance').then((m) => ({ default: m.InvoiceDetailPage })));
const PaymentsPage = lazy(() => import('./pages/Finance').then((m) => ({ default: m.PaymentsPage })));
const ReportsPage = lazy(() => import('./pages/Reports').then((m) => ({ default: m.ReportsPage })));
const IntegrationsPage = lazy(() => import('./pages/Integrations').then((m) => ({ default: m.IntegrationsPage })));
const RolesPage = lazy(() => import('./pages/Admin').then((m) => ({ default: m.RolesPage })));
const AuditPage = lazy(() => import('./pages/Admin').then((m) => ({ default: m.AuditPage })));
const SettingsPage = lazy(() => import('./pages/Admin').then((m) => ({ default: m.SettingsPage })));

installViewportGestures();

function Home() {
  const { can, scope } = useAuth();
  if (can('reports', 'read')) return <OverviewPage />;
  if (scope('leads', 'read') === 'own') return <Navigate to="/my-leads" replace />;
  return <Navigate to="/orders" replace />;
}

function Root() {
  const { me, loading, error, refresh } = useAuth();
  if (loading) return <Loading label="Starting…" />;
  if (!me && error) return <div className="mx-auto max-w-lg p-6"><ErrorBox error={error} onRetry={() => void refresh()} /></div>;
  if (!me) return <Suspense fallback={<Loading />}><LoginPage /></Suspense>;
  return (
    <Routes>
      <Route element={<Layout key={me.user.id} />}>
        <Route index element={<Home />} />
        <Route path="leads" element={<LeadsPage />} />
        <Route path="my-leads" element={<LeadsPage mine />} />
        <Route path="leads/:id" element={<LeadDetailPage />} />
        <Route path="follow-ups" element={<FollowUpsPage />} />
        <Route path="customers" element={<CustomersPage />} />
        <Route path="customers/:id" element={<CustomerDetailPage />} />
        <Route path="employees" element={<EmployeesPage />} />
        <Route path="teams" element={<TeamsPage />} />
        <Route path="surveys" element={<SurveysPage />} />
        <Route path="quotations" element={<QuotationsPage />} />
        <Route path="quotations/new" element={<QuoteBuilderPage />} />
        <Route path="quotations/:id" element={<QuoteDetailPage />} />
        <Route path="quotations/:id/edit" element={<QuoteBuilderPage />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="orders/:id" element={<OrderDetailPage />} />
        <Route path="invoices" element={<InvoicesPage />} />
        <Route path="invoices/:id" element={<InvoiceDetailPage />} />
        <Route path="payments" element={<PaymentsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="integrations" element={<IntegrationsPage />} />
        <Route path="roles" element={<RolesPage />} />
        <Route path="audit" element={<AuditPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Root />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
