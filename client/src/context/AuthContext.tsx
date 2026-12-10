import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '../services/api';
import { UserDTO, UserRole } from '@shared/types';

interface AuthContextType {
  user: UserDTO | null;
  token: string | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<UserDTO>;
  updateUserSession: (updatedUser: UserDTO) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/**
 * The session check starts as soon as this module loads (in parallel with React starting up and
 * the first page's code downloading) instead of after the first render.
 */
let initialMe: Promise<UserDTO | null> | null = localStorage.getItem('auditflow_token')
  ? api.get('/auth/me').then(
      (res) => res.data.user as UserDTO,
      () => null
    )
  : null;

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

  useEffect(() => {
    const fetchMe = async () => {
      const storedToken = localStorage.getItem('auditflow_token');
      if (!storedToken) {
        setIsLoading(false);
        return;
      }
      const pending = initialMe || api.get('/auth/me').then((res) => res.data.user as UserDTO, () => null);
      initialMe = null;
      const me = await pending;
      if (me) {
        setUser(me);
      } else {
        localStorage.removeItem('auditflow_token');
        setUser(null);
      }
      setIsLoading(false);
    };

    fetchMe();
  }, []);

  const login = async (email: string, password: string) => {
    const res = await api.post('/auth/login', { email, password });
    const { token: newToken, user: newUser } = res.data;
    localStorage.setItem('auditflow_token', newToken);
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
