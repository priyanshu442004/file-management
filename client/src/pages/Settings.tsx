import React, { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Settings as SettingsIcon,
  Building2,
  UserCircle2,
  CheckCircle2,
  AlertCircle,
  Save,
  Pencil,
  X,
  Lock,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWorkspaceSettings } from '../components/layout/Sidebar';
import api from '../services/api';
import { ChecklistLibraryPanel } from '../components/ChecklistLibraryPanel';
import { LIBRARY_ROLES, hasRole } from '@shared/types';

const WORKSPACE_FIELDS: { key: string; label: string; type?: string; mono?: boolean }[] = [
  { key: 'firm_name', label: 'Firm Name' },
  { key: 'firm_registration_no', label: 'Firm Registration No. (FRN)', mono: true },
  { key: 'firm_email', label: 'Firm Email', type: 'email' },
  { key: 'firm_phone', label: 'Firm Phone' },
  { key: 'firm_address', label: 'Firm Address' },
  { key: 'framework_standard', label: 'Framework Standard' },
  { key: 'max_engagement_days', label: 'Max Engagement Window (Days)', type: 'number' },
];

const WORKSPACE_EDIT_ROLES = ['Super Admin', 'Admin', 'Partner'];

type Msg = { type: 'success' | 'error'; text: string } | null;

const Notice: React.FC<{ msg: Msg }> = ({ msg }) =>
  msg ? (
    <div
      className={`p-2.5 rounded-lg border flex items-center space-x-2 text-xs font-medium ${
        msg.type === 'success'
          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
          : 'bg-red-50 border-red-200 text-red-800'
      }`}
    >
      {msg.type === 'success' ? (
        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
      ) : (
        <AlertCircle className="w-4 h-4 text-red-600" />
      )}
      <span>{msg.text}</span>
    </div>
  ) : null;

export const Settings: React.FC = () => {
  const { user, updateUserSession } = useAuth();
  const queryClient = useQueryClient();
  const canEditWorkspace = WORKSPACE_EDIT_ROLES.includes(user?.role || '');

  // ---------------- My Profile ----------------
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileName, setProfileName] = useState(user?.name || '');
  const [profileEmail, setProfileEmail] = useState(user?.email || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<Msg>(null);

  const resetProfileForm = () => {
    setProfileName(user?.name || '');
    setProfileEmail(user?.email || '');
    setCurrentPassword('');
    setNewPassword('');
  };

  useEffect(() => {
    resetProfileForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const handleProfileUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    setProfileSaving(true);
    try {
      const payload: any = { name: profileName, email: profileEmail };
      if (newPassword.trim()) {
        payload.current_password = currentPassword;
        payload.new_password = newPassword;
      }
      const res = await api.put('/auth/profile', payload);
      if (res.data.user) updateUserSession(res.data.user);
      setCurrentPassword('');
      setNewPassword('');
      setEditingProfile(false);
      setProfileMsg({ type: 'success', text: 'Profile updated successfully!' });
    } catch (err: any) {
      setProfileMsg({ type: 'error', text: err.response?.data?.error || 'Failed to update profile.' });
    } finally {
      setProfileSaving(false);
    }
  };

  // ---------------- Workspace ----------------
  const { data: workspace } = useWorkspaceSettings();
  const [editingWorkspace, setEditingWorkspace] = useState(false);
  const [wsForm, setWsForm] = useState<Record<string, string>>({});
  const [wsMsg, setWsMsg] = useState<Msg>(null);

  useEffect(() => {
    if (workspace && !editingWorkspace) setWsForm(workspace);
  }, [workspace, editingWorkspace]);

  const saveWorkspace = useMutation({
    mutationFn: async (payload: Record<string, string>) => (await api.put('/settings/workspace', payload)).data,
    onSuccess: (res) => {
      queryClient.setQueryData(['workspaceSettings'], res.data);
      setEditingWorkspace(false);
      setWsMsg({ type: 'success', text: 'Workspace details saved.' });
    },
    onError: (err: any) => setWsMsg({ type: 'error', text: err.response?.data?.error || 'Failed to save workspace.' }),
  });

  const inputCls =
    'w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none bg-white';

  return (
    <div className="space-y-6">
      <div className="pb-3 border-b border-slate-200">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
          <SettingsIcon className="w-6 h-6 text-blue-700" />
          My Profile & Workspace
        </h1>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* ---------------- My Profile Card ---------------- */}
        <form
          onSubmit={handleProfileUpdate}
          className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center space-x-2">
              <UserCircle2 className="w-5 h-5 text-blue-600" />
              <h2 className="text-sm font-bold text-slate-900">My Profile</h2>
              <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-bold text-[10px]">
                {user?.role}
              </span>
            </div>
            {!editingProfile ? (
              <button
                type="button"
                onClick={() => {
                  setProfileMsg(null);
                  setEditingProfile(true);
                }}
                className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 font-semibold cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  resetProfileForm();
                  setEditingProfile(false);
                }}
                className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50 font-semibold cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            )}
          </div>

          <Notice msg={profileMsg} />

          {!editingProfile ? (
            <div className="space-y-2.5">
              {[
                ['Full Name', user?.name],
                ['Email Address', user?.email],
                ['Login ID', user?.login_id],
                ['Role / Designation', user?.role],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between py-1.5 border-b border-slate-50">
                  <span className="text-slate-500">{label}</span>
                  <span className="font-semibold text-slate-900">{value || '-'}</span>
                </div>
              ))}
              <div className="flex justify-between py-1.5">
                <span className="text-slate-500">Password</span>
                <span className="font-mono text-slate-700">••••••••</span>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={profileEmail}
                  onChange={(e) => setProfileEmail(e.target.value)}
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <span className="block font-bold text-slate-600 text-[11px] uppercase">
                  Change Password (Optional)
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="password"
                    placeholder="Current Password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className={inputCls}
                  />
                  <input
                    type="password"
                    placeholder="New Password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold transition cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{profileSaving ? 'Saving...' : 'Save Profile'}</span>
                </button>
              </div>
            </div>
          )}
        </form>

        {/* ---------------- Workspace Card ---------------- */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setWsMsg(null);
            saveWorkspace.mutate(wsForm);
          }}
          className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center space-x-2.5">
              <Building2 className="w-5 h-5 text-emerald-600" />
              <h2 className="text-sm font-bold text-slate-900">Firm & Workspace</h2>
            </div>
            {canEditWorkspace ? (
              !editingWorkspace ? (
                <button
                  type="button"
                  onClick={() => {
                    setWsMsg(null);
                    setWsForm(workspace || {});
                    setEditingWorkspace(true);
                  }}
                  className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-semibold cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingWorkspace(false)}
                  className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50 font-semibold cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              )
            ) : (
              <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 font-semibold">
                <Lock className="w-3 h-3" /> Editable by Admin / Partner
              </span>
            )}
          </div>

          <Notice msg={wsMsg} />

          <div className="space-y-2.5">
            <div className="flex justify-between py-1.5 border-b border-slate-50">
              <span className="text-slate-500">Login ID</span>
              <span className="font-mono font-semibold text-slate-800">{user?.login_id || '-'}</span>
            </div>
            {WORKSPACE_FIELDS.map((f) =>
              editingWorkspace ? (
                <div key={f.key}>
                  <label className="block font-semibold text-slate-700 mb-1">{f.label}</label>
                  <input
                    type={f.type || 'text'}
                    min={f.type === 'number' ? 1 : undefined}
                    value={wsForm[f.key] ?? ''}
                    onChange={(e) => setWsForm((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    className={`${inputCls} ${f.mono ? 'font-mono' : ''}`}
                  />
                </div>
              ) : (
                <div key={f.key} className="flex justify-between gap-4 py-1.5 border-b border-slate-50">
                  <span className="text-slate-500 shrink-0">{f.label}</span>
                  <span className={`font-semibold text-slate-900 text-right ${f.mono ? 'font-mono' : ''}`}>
                    {workspace?.[f.key] || '-'}
                    {f.key === 'max_engagement_days' && workspace?.[f.key] ? ' Days' : ''}
                  </span>
                </div>
              )
            )}
          </div>

          {editingWorkspace && (
            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={saveWorkspace.isPending}
                className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saveWorkspace.isPending ? 'Saving...' : 'Save Workspace'}</span>
              </button>
            </div>
          )}
        </form>
      </div>

      {hasRole(user?.role, LIBRARY_ROLES) && <ChecklistLibraryPanel />}
    </div>
  );
};
