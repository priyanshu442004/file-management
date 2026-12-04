import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import api from '../services/api';
import { KeyRound, Lock, Eye, EyeOff, ArrowLeft, Check, X } from 'lucide-react';
import { REDIRECT_KEY } from '../utils/links';

const RULES: { label: string; test: (pw: string) => boolean }[] = [
  { label: 'At least 8 characters', test: (pw) => pw.length >= 8 },
  { label: 'At least one letter', test: (pw) => /[A-Za-z]/.test(pw) },
  { label: 'At least one number', test: (pw) => /[0-9]/.test(pw) },
];

/**
 * First-login password reset. Accounts on a default password are sent here and cannot open any
 * other page (the server also refuses every other API call) until they save a new password.
 * "Back to sign in" signs out, so a different Mail ID can be used.
 */
export const ResetPassword: React.FC = () => {
  const { user, updateUserSession, logout } = useAuth();
  const navigate = useNavigate();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const value = pw.trim();
  const rulesOk = RULES.every((r) => r.test(value));
  const matches = value.length > 0 && value === confirm.trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!rulesOk) {
      setError('The new password does not meet the requirements below.');
      return;
    }
    if (!matches) {
      setError('The two passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      const res = await api.post('/auth/change-password', { new_password: value });
      updateUserSession(res.data.user);
      const t = sessionStorage.getItem(REDIRECT_KEY);
      sessionStorage.removeItem(REDIRECT_KEY);
      navigate(t && t.startsWith('/') && !t.startsWith('/login') && !t.startsWith('/reset-password') ? t : '/dashboard', {
        replace: true,
      });
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not save the new password. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'block w-full pl-10 pr-10 py-2 text-sm bg-slate-900/80 border border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent';

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col justify-center py-12 sm:px-6 lg:px-8 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-800 via-slate-900 to-black">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <div className="inline-block px-6 py-4 bg-white rounded-2xl shadow-xl shadow-blue-500/10 mb-4 border border-slate-700/50">
          <img src="/logo.png" alt="Agarwal & Saxena - Chartered Accountants" className="h-16 sm:h-20 w-auto object-contain mx-auto" />
        </div>
        <p className="text-xs text-slate-400 font-medium">Audit & Financial File Management System</p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md px-4">
        <div className="bg-slate-800/90 py-8 px-6 shadow-2xl rounded-2xl border border-slate-700/80 backdrop-blur-sm sm:px-10">
          <div className="flex items-start space-x-3 mb-5">
            <div className="p-2 rounded-lg bg-blue-600/20 text-blue-300">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">Set your new password</h1>
              <p className="text-xs text-slate-400 mt-0.5">
                You signed in with the default password. Choose your own password to continue; you will use it from now on.
              </p>
              {user && (
                <p className="text-[11px] text-slate-500 mt-1.5">
                  Signed in as <span className="text-slate-300">{user.email}</span>
                  {user.login_id ? <> ({user.login_id})</> : null}
                </p>
              )}
            </div>
          </div>

          {error && (
            <div role="alert" className="mb-4 p-3 rounded-lg bg-red-950/80 border border-red-700/50 text-red-200 text-xs">
              {error}
            </div>
          )}

          <form className="space-y-4" onSubmit={handleSubmit}>
            <div>
              <label htmlFor="new-password" className="block text-xs font-medium text-slate-300 mb-1">
                New password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  id="new-password"
                  type={show ? 'text' : 'password'}
                  autoComplete="new-password"
                  autoFocus
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                  className={inputClass}
                  placeholder="Enter a new password"
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  aria-label={show ? 'Hide passwords' : 'Show passwords'}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-200"
                >
                  {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <ul className="mt-2 space-y-1">
                {RULES.map((r) => {
                  const ok = r.test(value);
                  return (
                    <li key={r.label} className={`flex items-center gap-1.5 text-[11px] ${ok ? 'text-emerald-400' : 'text-slate-500'}`}>
                      {ok ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />} {r.label}
                    </li>
                  );
                })}
              </ul>
            </div>

            <div>
              <label htmlFor="confirm-password" className="block text-xs font-medium text-slate-300 mb-1">
                Confirm new password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  id="confirm-password"
                  type={show ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  className={inputClass}
                  placeholder="Re-enter the new password"
                />
              </div>
              {confirm.length > 0 && !matches && <p className="mt-1 text-[11px] text-red-400">Passwords do not match.</p>}
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full flex justify-center items-center space-x-2 py-2.5 px-4 border border-transparent rounded-lg shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition"
            >
              {saving ? 'Saving...' : 'Save new password'}
            </button>
          </form>

          <button
            type="button"
            onClick={logout}
            className="mt-4 w-full flex items-center justify-center gap-1.5 py-2 px-4 rounded-lg border border-slate-700 bg-slate-900/60 hover:bg-slate-700/50 text-xs font-medium text-slate-300 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in (use a different Mail ID)
          </button>
        </div>
      </div>
    </div>
  );
};

export default ResetPassword;
