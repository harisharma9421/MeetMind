import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from './AuthContext';

const WorkspaceContext = createContext(null);

export function WorkspaceProvider({ children }) {
  const { user } = useAuth();
  const [workspaces, setWorkspaces] = useState([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState(
    () => localStorage.getItem('meetmind_workspace_id') || '',
  );
  const [projects, setProjects] = useState([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [loading, setLoading] = useState(false);

  const refreshWorkspaces = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const { data } = await api.get('/workspaces');
      const list = data.workspaces || [];
      setWorkspaces(list);
      const saved = localStorage.getItem('meetmind_workspace_id');
      const valid = list.find((w) => w.id === saved) || list[0];
      if (valid) {
        localStorage.setItem('meetmind_workspace_id', valid.id);
        setActiveWorkspaceId(valid.id);
      }
    } catch {
      // Keep graceful state; page-level ErrorState surfaces connectivity issues.
    } finally {
      setLoading(false);
    }
  }, [user]);

  const refreshWorkspaceMeta = useCallback(async () => {
    if (!user || !activeWorkspaceId) return;
    try {
      const [projRes, notifRes] = await Promise.all([
        api.get('/workspaces/current/projects'),
        api.get('/notifications'),
      ]);
      setProjects(projRes.data.projects || []);
      const unread = (notifRes.data.notifications || []).filter((n) => !n.readAt).length;
      setUnreadNotifications(unread);
    } catch {
      // Non-fatal
    }
  }, [user, activeWorkspaceId]);

  useEffect(() => {
    refreshWorkspaces();
  }, [refreshWorkspaces]);

  useEffect(() => {
    refreshWorkspaceMeta();
  }, [refreshWorkspaceMeta]);

  const selectWorkspace = (workspaceId) => {
    localStorage.setItem('meetmind_workspace_id', workspaceId);
    setActiveWorkspaceId(workspaceId);
  };

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;
  const canEdit = ['Owner', 'Admin', 'Member'].includes(activeWorkspace?.role || 'Owner');
  const isAdmin = ['Owner', 'Admin'].includes(activeWorkspace?.role || 'Owner');

  return (
    <WorkspaceContext.Provider
      value={{
        workspaces,
        activeWorkspace,
        activeWorkspaceId,
        selectWorkspace,
        projects,
        unreadNotifications,
        refreshWorkspaces,
        refreshWorkspaceMeta,
        loading,
        canEdit,
        isAdmin,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  return useContext(WorkspaceContext);
}
