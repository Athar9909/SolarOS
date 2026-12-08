import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './index.css';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { AuthProvider, ToastProvider, useAuth } from './lib/app';
import { LoginPage } from './pages/Login';
import { OverviewPage } from './pages/Overview';
import { LeadsPage } from './pages/Leads';
import { LeadDetailPage } from './pages/LeadDetail';
import { FollowUpsPage } from './pages/FollowUps';
import { CustomersPage, CustomerDetailPage } from './pages/Customers';
import { EmployeesPage, TeamsPage } from './pages/Employees';
import { SurveysPage } from './pages/Surveys';
import { QuotationsPage, QuoteDetailPage, QuoteBuilderPage } from './pages/Quotations';
import { OrdersPage, OrderDetailPage } from './pages/Orders';
import { InvoicesPage, InvoiceDetailPage, PaymentsPage } from './pages/Finance';
import { ReportsPage } from './pages/Reports';
import { IntegrationsPage } from './pages/Integrations';
import { RolesPage, AuditPage, SettingsPage } from './pages/Admin';

function Home() {
  const { can, scope } = useAuth();
  if (can('reports', 'read')) return <OverviewPage />;
  if (scope('leads', 'read') === 'own') return <Navigate to="/my-leads" replace />;
  return <Navigate to="/orders" replace />;
}

function Root() {
  const { me, loading } = useAuth();
  if (loading) return <Loading label="Starting…" />;
  if (!me) return <LoginPage />;
  return (
    <Routes>
      <Route element={<Layout />}>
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
