import { LoaderCircle } from 'lucide-react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { WorkspaceProvider } from './context/WorkspaceContext';
import { ToastProvider } from './components/ui/Toast';
import { AppShell } from './layouts/AppShell';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { DashboardPage } from './pages/DashboardPage';
import { MeetingsPage } from './pages/MeetingsPage';
import { RecorderPage } from './pages/RecorderPage';
import { MeetingDetailPage } from './pages/MeetingDetailPage';
import { AssistantPage } from './pages/AssistantPage';
import { TasksPage } from './pages/TasksPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { ReportsPage } from './pages/ReportsPage';
import { KnowledgeBasePage } from './pages/KnowledgeBasePage';
import { EvaluationsPage } from './pages/EvaluationsPage';
import { JobsPage } from './pages/JobsPage';
import { DatasetsPage } from './pages/DatasetsPage';
import { ProjectOverviewPage } from './pages/ProjectOverviewPage';
import { TeamPage } from './pages/TeamPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SystemHealthPage } from './pages/SystemHealthPage';
import { NotFoundPage } from './pages/NotFoundPage';

function LoginRedirect() {
  const loc = useLocation();
  const target = `${loc.pathname}${loc.search || ''}`;
  const to = target && target !== '/' ? `/login?redirect=${encodeURIComponent(target)}` : '/login';
  return <Navigate to={to} replace />;
}

function AppRoutes() {
  const { user, ready } = useAuth();

  if (!ready) {
    return (
      <div className="min-h-screen flex items-center justify-center gap-3 text-sm text-slate-500 bg-slate-50">
        <LoaderCircle className="animate-spin text-indigo-600" size={22} />
        <span>Loading MeetMind...</span>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/landing" element={<LandingPage />} />
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <AuthPage mode="login" />} />
      <Route path="/register" element={user ? <Navigate to="/" replace /> : <AuthPage mode="register" />} />
      <Route path="/forgot-password" element={user ? <Navigate to="/" replace /> : <AuthPage mode="forgot" />} />
      <Route path="/reset-password" element={user ? <Navigate to="/" replace /> : <AuthPage mode="reset" />} />
      <Route
        path="*"
        element={
          user ? (
            <WorkspaceProvider>
              <AppShell>
                <Routes>
                  <Route path="/" element={<DashboardPage />} />
                  <Route path="/onboarding" element={<OnboardingPage />} />
                  <Route path="/meetings" element={<MeetingsPage />} />
                  <Route path="/recorder" element={<RecorderPage />} />
                  <Route path="/upload" element={<RecorderPage />} />
                  <Route path="/meeting/:id" element={<MeetingDetailPage />} />
                  <Route path="/assistant" element={<AssistantPage />} />
                  <Route path="/tasks" element={<TasksPage initialView="list" />} />
                  <Route path="/kanban" element={<TasksPage initialView="kanban" />} />
                  <Route path="/calendar" element={<TasksPage initialView="calendar" />} />
                  <Route path="/analytics" element={<AnalyticsPage />} />
                  <Route path="/reports" element={<ReportsPage />} />
                  <Route path="/project" element={<ProjectOverviewPage />} />
                  <Route path="/knowledge-base" element={<KnowledgeBasePage />} />
                  <Route path="/evaluations" element={<EvaluationsPage />} />
                  <Route path="/datasets" element={<DatasetsPage />} />
                  <Route path="/jobs" element={<JobsPage />} />
                  <Route path="/team" element={<TeamPage />} />
                  <Route path="/notifications" element={<NotificationsPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/system-health" element={<SystemHealthPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </AppShell>
            </WorkspaceProvider>
          ) : (
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="*" element={<LoginRedirect />} />
            </Routes>
          )
        }
      />
    </Routes>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </ToastProvider>
  );
}
