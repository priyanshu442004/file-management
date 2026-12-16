import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useAuth } from './context/AuthContext';
import { Layout } from './components/layout/Layout';
import { Login } from './pages/Login';

// Pages load on demand, so the first visit only downloads the shell and the page being opened
// A failed download (flaky network) is tried once more before the error boundary takes over
const retry = <T,>(loader: () => Promise<T>): Promise<T> =>
  loader().catch(() => new Promise<T>((resolve, reject) => setTimeout(() => loader().then(resolve, reject), 600)));
const named = <K extends string>(loader: () => Promise<Record<K, React.ComponentType<any>>>, name: K) =>
  lazy(() => retry(loader).then((m) => ({ default: m[name] })));
export const pageLoaders = {
  dashboard: () => import('./pages/Dashboard'),
  engagements: () => import('./pages/Engagements'),
  checklist: () => import('./pages/EngagementChecklist'),
  subChecklist: () => import('./pages/SubChecklist'),
};
const ResetPassword = named(() => import('./pages/ResetPassword'), 'ResetPassword');
const Dashboard = named(pageLoaders.dashboard, 'Dashboard');
const Clients = named(() => import('./pages/Clients'), 'Clients');
const Engagements = named(pageLoaders.engagements, 'Engagements');
const EngagementChecklist = named(pageLoaders.checklist, 'EngagementChecklist');
const SubChecklist = named(pageLoaders.subChecklist, 'SubChecklist');
const WorkingPapers = named(() => import('./pages/WorkingPapers'), 'WorkingPapers');
const Staff = named(() => import('./pages/Staff'), 'Staff');
const AuditTrail = named(() => import('./pages/AuditTrail'), 'AuditTrail');
const Settings = named(() => import('./pages/Settings'), 'Settings');
import {
  UserRole,
  ALL_ROLES,
  MANAGEMENT_ROLES,
  STAFF_MANAGER_ROLES,
  AUDIT_TRAIL_ROLES,
} from '@shared/types';
import { REDIRECT_KEY } from './utils/links';

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900 text-white text-sm">
        <div className="flex flex-col items-center space-y-3">
          <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
          <span>Loading Agarwal & Saxena Session...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    // Remember deep links (e.g. copied checklist links) so the user lands there after sign-in
    const target = location.pathname + location.search;
    if (target && target !== '/' && target !== '/dashboard') {
      sessionStorage.setItem(REDIRECT_KEY, target);
    }
    return <Navigate to="/login" replace />;
  }

  // Default password: the only page available is the reset page
  if (user.must_change_password) {
    return <Navigate to="/reset-password" replace />;
  }

  return <>{children}</>;
};

/** /reset-password is only for signed-in users who still have to replace their default password. */
const ResetPasswordRoute: React.FC = () => {
  const { user, isLoading } = useAuth();
  if (isLoading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.must_change_password) return <Navigate to="/dashboard" replace />;
  return (
    <Suspense fallback={null}>
      <ResetPassword />
    </Suspense>
  );
};

const RoleGuard: React.FC<{ allowedRoles: UserRole[]; children: React.ReactNode }> = ({
  allowedRoles,
  children,
}) => {
  const { user } = useAuth();

  if (!user || !allowedRoles.includes(user.role as UserRole)) {
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
};

// Old "Audit & Checklists" links (/audit-types?engagementId=..) now open the engagement checklist
const LegacyAuditTypesRedirect: React.FC = () => {
  const [params] = useSearchParams();
  const engagementId = params.get('engagementId');
  return <Navigate to={engagementId ? `/engagements/${engagementId}/checklist` : '/engagements'} replace />;
};

export const App: React.FC = () => {
  const location = useLocation();
  return (
    <ErrorBoundary fullScreen resetKey={location.pathname}>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/reset-password" element={<ResetPasswordRoute />} />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />

        {/* Clients */}
        <Route
          path="clients"
          element={
            <RoleGuard allowedRoles={MANAGEMENT_ROLES}>
              <Clients />
            </RoleGuard>
          }
        />

        {/* Audit Engagements -> Checklist -> Sub Checklist */}
        <Route
          path="engagements"
          element={
            <RoleGuard allowedRoles={ALL_ROLES}>
              <Engagements />
            </RoleGuard>
          }
        />
        <Route
          path="engagements/:engagementId/checklist"
          element={
            <RoleGuard allowedRoles={ALL_ROLES}>
              <EngagementChecklist />
            </RoleGuard>
          }
        />
        <Route
          path="engagements/:engagementId/checklist/:workingId"
          element={
            <RoleGuard allowedRoles={ALL_ROLES}>
              <SubChecklist />
            </RoleGuard>
          }
        />

        {/* Working Papers (client-wise documents) */}
        <Route
          path="working-papers"
          element={
            <RoleGuard allowedRoles={ALL_ROLES}>
              <WorkingPapers />
            </RoleGuard>
          }
        />

        {/* Staff (Onboarding + Users & Access) */}
        <Route
          path="staff"
          element={
            <RoleGuard allowedRoles={STAFF_MANAGER_ROLES}>
              <Staff />
            </RoleGuard>
          }
        />

        {/* Audit Trail */}
        <Route
          path="audit-trail"
          element={
            <RoleGuard allowedRoles={AUDIT_TRAIL_ROLES}>
              <AuditTrail />
            </RoleGuard>
          }
        />

        {/* Settings -> My Profile & Workspace */}
        <Route path="settings" element={<Settings />} />

        {/* Legacy routes from removed modules */}
        <Route path="audit-types" element={<LegacyAuditTypesRedirect />} />
        <Route path="evidence-review" element={<Navigate to="/engagements" replace />} />
        <Route path="users" element={<Navigate to="/staff" replace />} />
      </Route>

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
    </ErrorBoundary>
  );
};

export default App;
