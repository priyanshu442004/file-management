import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '../services/api';
import { UserDTO, UserRole } from '@shared/types';

interface AuthContextType {
  user: UserDTO | null;
  token: string | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<UserDTO>;
  googleLogin: (email: string, name: string, googleId: string) => Promise<void>;
  updateUserSession: (updatedUser: UserDTO) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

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
      try {
        const res = await api.get('/auth/me');
        setUser(res.data.user);
      } catch (err) {
        localStorage.removeItem('auditflow_token');
        setUser(null);
      } finally {
        setIsLoading(false);
      }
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

  const googleLogin = async (email: string, name: string, googleId: string) => {
    const res = await api.post('/auth/google', { email, name, google_id: googleId });
    const { token: newToken, user: newUser } = res.data;
    localStorage.setItem('auditflow_token', newToken);
    setToken(newToken);
    setUser(newUser);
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
        googleLogin,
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
