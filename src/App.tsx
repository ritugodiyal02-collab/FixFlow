import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/src/auth/AuthContext';
import { getRoleHomePath } from '@/src/auth/demoUsers';
import { RequireRole } from '@/src/auth/RouteGuard';
import { ManagerLayout } from '@/src/layouts/ManagerLayout';
import { TechnicianLayout } from '@/src/layouts/TechnicianLayout';
import { LoginPage } from '@/src/pages/LoginPage';
import { NotFoundPage } from '@/src/pages/NotFoundPage';
import { ManagerApprovalsPage } from '@/src/pages/manager/ManagerApprovalsPage';
import { ManagerDashboardPage } from '@/src/pages/manager/ManagerDashboardPage';
import { ManagerJobsPage } from '@/src/pages/manager/ManagerJobsPage';
import { ManagerSlaAlertsPage } from '@/src/pages/manager/ManagerSlaAlertsPage';
import { TechnicianJobDetailPage } from '@/src/pages/technician/TechnicianJobDetailPage';
import { TechnicianJobsPage } from '@/src/pages/technician/TechnicianJobsPage';

function RootRedirect() {
  const { user } = useAuth();
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={getRoleHomePath(user.role)} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/login" element={<LoginPage />} />

          {/* Technician workspace */}
          <Route
            path="/technician"
            element={
              <RequireRole allowedRoles={['technician']}>
                <TechnicianLayout />
              </RequireRole>
            }
          >
            <Route index element={<Navigate to="/technician/jobs" replace />} />
            <Route path="jobs" element={<TechnicianJobsPage />} />
            <Route path="jobs/:jobId" element={<TechnicianJobDetailPage />} />
          </Route>

          {/* Service Manager workspace */}
          <Route
            path="/manager"
            element={
              <RequireRole allowedRoles={['manager']}>
                <ManagerLayout />
              </RequireRole>
            }
          >
            <Route index element={<Navigate to="/manager/dashboard" replace />} />
            <Route path="dashboard" element={<ManagerDashboardPage />} />
            <Route path="approvals" element={<ManagerApprovalsPage />} />
            <Route path="jobs" element={<ManagerJobsPage />} />
            <Route path="sla-alerts" element={<ManagerSlaAlertsPage />} />
          </Route>

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
