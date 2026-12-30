import { Navigate, Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { ApprovalsPage } from './pages/Approvals';
import { AuditPage } from './pages/Audit';
import { ContractDetailPage } from './pages/ContractDetail';
import { ContractNewPage } from './pages/ContractNew';
import { ContractsPage } from './pages/Contracts';
import { DashboardPage } from './pages/Dashboard';
import { DocumentPage } from './pages/Document';
import { LibrariesPage } from './pages/Libraries';
import { LoginPage } from './pages/Login';
import { FlowsPage } from './pages/Flows';
import { PartnerPage, PartnersPage } from './pages/Partners';
import { RetentionPage } from './pages/Retention';
import { SearchPage } from './pages/Search';
import { SettingsPage } from './pages/Settings';
import { SessionProvider, useSession } from './session';
import { ToastProvider } from './toast';

function Routed() {
  const { me, ready } = useSession();
  if (!ready) return <Loading />;
  if (!me) return <LoginPage />;
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/libraries" element={<LibrariesPage />} />
        <Route path="/libraries/:libraryId" element={<LibrariesPage />} />
        <Route path="/documents/:id" element={<DocumentPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/contracts" element={<ContractsPage />} />
        <Route path="/contracts/new" element={<ContractNewPage />} />
        <Route path="/contracts/:id" element={<ContractDetailPage />} />
        <Route path="/partners" element={<PartnersPage />} />
        <Route path="/partners/:id" element={<PartnerPage />} />
        <Route path="/approvals" element={<ApprovalsPage />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/retention" element={<RetentionPage />} />
        <Route path="/flows" element={<FlowsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

export function App() {
  return (
    <SessionProvider>
      <ToastProvider>
        <Routed />
      </ToastProvider>
    </SessionProvider>
  );
}
