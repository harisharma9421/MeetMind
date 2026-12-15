import { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('meetmind_user'));
    } catch {
      return null;
    }
  });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const logout = () => setUser(null);
    window.addEventListener('meetmind:logout', logout);
    const token = localStorage.getItem('meetmind_token');
    if (!token) {
      setReady(true);
      return () => window.removeEventListener('meetmind:logout', logout);
    }
    api
      .get('/auth/profile')
      .then(({ data }) => {
        const profile = data.user || data;
        localStorage.setItem('meetmind_user', JSON.stringify(profile));
        setUser(profile);
      })
      .catch(() => setUser(null))
      .finally(() => setReady(true));
    return () => window.removeEventListener('meetmind:logout', logout);
  }, []);

  const signIn = (token, nextUser, workspaceId) => {
    localStorage.setItem('meetmind_token', token);
    localStorage.setItem('meetmind_user', JSON.stringify(nextUser));
    if (workspaceId) {
      localStorage.setItem('meetmind_workspace_id', workspaceId);
    }
    setUser(nextUser);
  };

  const signOut = () => {
    localStorage.removeItem('meetmind_token');
    localStorage.removeItem('meetmind_user');
    localStorage.removeItem('meetmind_workspace_id');
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, setUser, ready, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
