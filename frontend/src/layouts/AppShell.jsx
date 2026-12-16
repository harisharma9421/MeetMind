import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AudioLines,
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Cpu,
  Database,
  FileText,
  FlaskConical,
  FolderKanban,
  Kanban,
  LayoutDashboard,
  ListTodo,
  LogOut,
  Menu,
  MessageSquare,
  Mic,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { initials } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { FormField, inputClassName } from '../components/ui/FormField';
import { api, messageOf } from '../api';
import { useToast } from '../components/ui/Toast';

const PRIMARY_NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/meetings', label: 'Meetings', icon: FileText },
  { to: '/recorder', label: 'Recorder', icon: Mic },
  { to: '/assistant', label: 'AI Assistant', icon: MessageSquare },
  { to: '/tasks', label: 'Action Items', icon: ListTodo },
  { to: '/kanban', label: 'Kanban', icon: Kanban },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
];

const PROJECT_CHILD_ITEMS = [
  { to: '/knowledge-base', label: 'Knowledge Base', icon: BookOpen },
  { to: '/evaluations', label: 'AI Evals', icon: FlaskConical },
  { to: '/datasets', label: 'Datasets', icon: Database },
  { to: '/jobs', label: 'Background Jobs', icon: Cpu },
  { to: '/system-health', label: 'System Health', icon: Activity },
];

const SECONDARY_NAV_ITEMS = [
  { to: '/team', label: 'Team', icon: Users },
  { to: '/notifications', label: 'Notifications', icon: Bell, badgeKey: 'notifications' },
  { to: '/settings', label: 'Settings', icon: Settings },
];

const ALL_NAV_ITEMS = [
  ...PRIMARY_NAV_ITEMS,
  { to: '/project', label: 'Project' },
  ...PROJECT_CHILD_ITEMS,
  ...SECONDARY_NAV_ITEMS,
];

export function AppShell({ children }) {
  const { user, signOut } = useAuth();
  const { workspaces, activeWorkspace, selectWorkspace, unreadNotifications, refreshWorkspaces, canEdit } = useWorkspace();
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('meetmind_project_nav_open');
      return saved === null ? false : saved === 'true';
    } catch {
      return false;
    }
  });
  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const [creatingWs, setCreatingWs] = useState(false);
  const [wsName, setWsName] = useState('');
  const [wsBusy, setWsBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchRef = useRef(null);

  const isProjectChildActive =
    location.pathname === '/project' ||
    PROJECT_CHILD_ITEMS.some((item) => location.pathname === item.to);

  useEffect(() => {
    if (isProjectChildActive) {
      setProjectOpen(true);
    }
  }, [isProjectChildActive]);

  function toggleProjectGroup() {
    setProjectOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('meetmind_project_nav_open', String(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  }

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const currentNav = location.pathname.startsWith('/meeting/')
    ? { label: 'Meeting Workspace' }
    : location.pathname === '/reports'
      ? { label: 'Reports' }
      : location.pathname === '/onboarding'
        ? { label: 'Workspace Onboarding' }
        : ALL_NAV_ITEMS.find((item) => item.to === location.pathname) || { label: 'MeetMind' };

  async function handleCreateWorkspace(e) {
    e.preventDefault();
    if (!wsName.trim()) return;
    setWsBusy(true);
    try {
      const { data } = await api.post('/workspaces', { name: wsName.trim() });
      await refreshWorkspaces();
      selectWorkspace(data.workspace.id);
      setWsName('');
      setCreatingWs(false);
      setWsMenuOpen(false);
      toast?.success(`Workspace "${data.workspace.name}" created.`);
    } catch (err) {
      toast?.error(messageOf(err));
    } finally {
      setWsBusy(false);
    }
  }

  function handleGlobalSearch(e) {
    e.preventDefault();
    const q = searchQuery.trim();
    navigate(q ? `/meetings?search=${encodeURIComponent(q)}` : '/meetings');
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[248px] bg-white border-r border-slate-200 flex flex-col transition-transform duration-200 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0 shadow-xl' : '-translate-x-full'
        }`}
      >
        <div className="px-4 pt-4 pb-3 border-b border-slate-100">
          <div className="flex items-center justify-between mb-3.5">
            <Link to="/" className="flex items-center gap-2.5" onClick={() => setSidebarOpen(false)}>
              <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                <AudioLines size={18} />
              </span>
              <span className="font-headline text-lg font-bold tracking-tight text-slate-900">MeetMind</span>
              <span className="font-mono-metric text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                2.0
              </span>
            </Link>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close navigation"
              className="lg:hidden p-1 rounded-lg text-slate-400 hover:bg-slate-100"
            >
              <X size={18} />
            </button>
          </div>

          {/* Workspace Switcher */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setWsMenuOpen((o) => !o)}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-slate-100/80 transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-6 h-6 rounded-md bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                  {initials(activeWorkspace?.name || 'W')}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">
                    {activeWorkspace?.name || 'Personal Workspace'}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {activeWorkspace?.role || 'Owner'} role
                  </p>
                </div>
              </div>
              <ChevronsUpDown size={15} className="text-slate-400 shrink-0" />
            </button>

            {wsMenuOpen && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-xl border border-slate-200 bg-white shadow-lg p-1.5 z-50">
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Workspaces
                </div>
                <div className="max-h-48 overflow-y-auto space-y-0.5">
                  {workspaces.map((ws) => (
                    <button
                      key={ws.id}
                      type="button"
                      onClick={() => {
                        selectWorkspace(ws.id);
                        setWsMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs text-left cursor-pointer ${
                        ws.id === activeWorkspace?.id ? 'bg-indigo-50 text-indigo-700 font-semibold' : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate">{ws.name}</span>
                      {ws.id === activeWorkspace?.id && <Check size={14} className="shrink-0" />}
                    </button>
                  ))}
                </div>
                <div className="border-t border-slate-100 mt-1.5 pt-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setWsMenuOpen(false);
                      setCreatingWs(true);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs font-semibold text-indigo-600 hover:bg-indigo-50 cursor-pointer"
                  >
                    <Plus size={14} /> Create workspace
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Navigation Links */}
        <nav aria-label="Primary Navigation" className="flex-1 overflow-y-auto sidebar-scroll px-3 py-3 space-y-0.5">
          {PRIMARY_NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-colors duration-150 ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700 font-semibold'
                    : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 font-medium'
                }`
              }
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon size={17} strokeWidth={1.85} className="shrink-0" />
                <span className="truncate">{label}</span>
              </span>
            </NavLink>
          ))}

          {/* Collapsible Project Group */}
          <div className="pt-2 mt-2 border-t border-slate-100">
            <div
              className={`flex items-center justify-between rounded-lg transition-colors duration-150 ${
                location.pathname === '/project'
                  ? 'bg-indigo-50 text-indigo-700'
                  : isProjectChildActive
                    ? 'text-indigo-700 bg-indigo-50/40'
                    : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <NavLink
                to="/project"
                onClick={() => {
                  setSidebarOpen(false);
                  if (!projectOpen) toggleProjectGroup();
                }}
                className="flex-1 flex items-center gap-2.5 px-2.5 py-2 text-[13px] font-medium min-w-0"
              >
                <FolderKanban size={17} strokeWidth={1.85} className="shrink-0" />
                <span className="truncate">Project</span>
              </NavLink>
              <button
                type="button"
                onClick={toggleProjectGroup}
                aria-expanded={projectOpen}
                aria-controls="sidebar-project-group"
                aria-label={projectOpen ? 'Collapse Project section' : 'Expand Project section'}
                className="p-2 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
              >
                {projectOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>
            </div>

            {projectOpen && (
              <div id="sidebar-project-group" className="mt-0.5 space-y-0.5 pl-4 border-l border-slate-200/80 ml-4">
                {PROJECT_CHILD_ITEMS.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[12.5px] transition-colors duration-150 ${
                        isActive
                          ? 'bg-indigo-50 text-indigo-700 font-semibold'
                          : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 font-medium'
                      }`
                    }
                  >
                    <Icon size={15} strokeWidth={1.85} className="shrink-0" />
                    <span className="truncate">{label}</span>
                  </NavLink>
                ))}
              </div>
            )}
          </div>

          {/* Secondary Workspace & Account Navigation */}
          <div className="pt-2 mt-2 border-t border-slate-100 space-y-0.5">
            {SECONDARY_NAV_ITEMS.map(({ to, label, icon: Icon, badgeKey }) => (
              <NavLink
                key={to}
                to={to}
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) =>
                  `flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-colors duration-150 ${
                    isActive
                      ? 'bg-indigo-50 text-indigo-700 font-semibold'
                      : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 font-medium'
                  }`
                }
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon size={17} strokeWidth={1.85} className="shrink-0" />
                  <span className="truncate">{label}</span>
                </span>
                {badgeKey === 'notifications' && unreadNotifications > 0 && (
                  <span className="font-mono-metric text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-600 text-white">
                    {unreadNotifications}
                  </span>
                )}
              </NavLink>
            ))}
          </div>
        </nav>

        {/* User Footer */}
        <div className="p-3 border-t border-slate-100">
          <div className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg">
            <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 text-xs font-bold flex items-center justify-center shrink-0">
              {initials(user?.name)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-900 truncate">{user?.name || 'User'}</p>
              <p className="text-[11px] text-slate-500 truncate">{user?.email}</p>
            </div>
            <button
              type="button"
              onClick={signOut}
              title="Sign out"
              aria-label="Sign out"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {sidebarOpen && (
        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-slate-900/35 lg:hidden"
        />
      )}

      {/* Main Content */}
      <div className="flex-1 lg:pl-[248px] flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-16 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <Menu size={20} />
            </button>
            <div className="hidden sm:flex items-center gap-2 text-xs whitespace-nowrap">
              <span className="text-slate-500 font-medium">{activeWorkspace?.name || 'Workspace'}</span>
              <span className="text-slate-300">/</span>
              <strong className="font-semibold text-slate-900">{currentNav.label}</strong>
            </div>

            <form onSubmit={handleGlobalSearch} className="relative flex-1 max-w-md ml-0 sm:ml-4">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                ref={searchRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search meetings..."
                className="w-full h-9 pl-9 pr-12 rounded-lg border border-slate-200 bg-slate-50/70 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
              />
              <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono-metric text-slate-400 bg-white border border-slate-200 rounded absolute right-2 top-1/2 -translate-y-1/2">
                Ctrl+K
              </kbd>
            </form>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 px-2.5 py-1 rounded-full bg-slate-100">
              <ShieldCheck size={13} className="text-emerald-600" />
              {activeWorkspace?.role || 'Owner'}
            </span>
            <Link
              to="/notifications"
              aria-label="Notifications"
              className="relative p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors"
            >
              <Bell size={18} />
              {unreadNotifications > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white" />
              )}
            </Link>
            {canEdit && (
              <Link to="/recorder">
                <Button size="sm">
                  <Plus size={15} />
                  <span className="hidden sm:inline">New meeting</span>
                </Button>
              </Link>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 lg:py-7 max-w-[1400px] w-full mx-auto">
          {children}
        </main>
      </div>

      {creatingWs && (
        <Modal
          title="Create workspace"
          subtitle="Organize meetings, projects, and action items for a team."
          onClose={() => setCreatingWs(false)}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleCreateWorkspace} className="space-y-4">
            <FormField label="Workspace name">
              <input
                className={inputClassName}
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                placeholder="e.g. Acme Product Engineering"
                required
                minLength={2}
                maxLength={120}
              />
            </FormField>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setCreatingWs(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={wsBusy}>
                Create workspace
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
