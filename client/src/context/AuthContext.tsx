import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '../services/api';
import { UserDTO, UserRole } from '@shared/types';

interface AuthContextType {
  user: UserDTO | null;
  token: string | null;
  isLoading: boolean;
  /** the session check could not reach the server and is being tried again */
  reconnecting: boolean;
  login: (email: string, password: string) => Promise<UserDTO>;
  updateUserSession: (updatedUser: UserDTO) => void;
  logout: () => void;
}

/** Set at sign-in: the next page asks for the location once. */
export const ASK_LOCATION_KEY = 'auditflow_ask_location';

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * The session check starts as soon as this module loads (in parallel with React starting up and
 * the first page's code downloading) instead of after the first render.
 */
type Me = UserDTO | 'signed-out' | 'unreachable';
const checkSession = (): Promise<Me> =>
  api.get('/auth/me', { timeout: 20000 }).then(
    (res) => (res.data?.user as UserDTO) || 'unreachable',
    // Only the server saying "this session is over" signs the user out. A restart during an update, a
    // database hiccup or a lost connection must not: the check is simply made again.
    (e) => (e?.response?.status === 401 || (e?.response?.status === 403 && e.response.data?.code === 'SESSION_INVALID') ? 'signed-out' : 'unreachable')
  );
let initialMe: Promise<Me> | null = localStorage.getItem('auditflow_token') ? checkSession() : null;

export const ROLE_EMAILS: Record<UserRole, string> = {
  'Super Admin': 'superadmin@agarwal.com',
  'Admin': 'admin@agarwal.com',
  'Partner': 'partner@agarwal.com',
  'Quality Partner': 'partner@agarwal.com',
  'Manager': 'lead@agarwal.com',
  'Senior': 'reviewer@agarwal.com',
  'Article Trainee': 'performer@agarwal.com',
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem('auditflow_token'));
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const [reconnecting, setReconnecting] = useState(false);

  useEffect(() => {
    let gone = false;
    const fetchMe = async () => {
      const storedToken = localStorage.getItem('auditflow_token');
      if (!storedToken) {
        setIsLoading(false);
        return;
      }
      let me = await (initialMe || (initialMe = checkSession()));
      for (let tries = 1; me === 'unreachable' && !gone; tries++) {
        if (tries >= 2) setReconnecting(true);
        await new Promise((r) => setTimeout(r, Math.min(8000, 700 * tries)));
        if (gone) return;
        me = await (initialMe = checkSession());
      }
      if (gone || me === 'unreachable') return;
      if (me === 'signed-out') {
        localStorage.removeItem('auditflow_token');
        setUser(null);
      } else setUser(me);
      setReconnecting(false);
      setIsLoading(false);
    };

    fetchMe();
    return () => {
      gone = true;
    };
  }, []);

  const login = async (email: string, password: string) => {
    const res = await api.post('/auth/login', { email, password });
    const { token: newToken, user: newUser } = res.data;
    localStorage.setItem('auditflow_token', newToken);
    sessionStorage.setItem(ASK_LOCATION_KEY, '1');
    setToken(newToken);
    setUser(newUser);
    return newUser as UserDTO;
  };

  const updateUserSession = (updatedUser: UserDTO) => {
    setUser(updatedUser);
  };

  const logout = () => {
    localStorage.removeItem('auditflow_token');
    setToken(null);
    setUser(null);
    window.location.href = '/login';
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isLoading,
        reconnecting,
        login,
        updateUserSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
