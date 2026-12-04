import React, { useState, useEffect } from 'react';
import { ScrollTable } from '../components/ScrollTable';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { UserDTO, UserRole, getVisibleSubordinateRoles, ROLE_HIERARCHY, STAFF_MANAGER_ROLES } from '@shared/types';
import {
  Users,
  UserPlus,
  ShieldCheck,
  CheckCircle,
  XCircle,
  KeyRound,
  Filter,
  Search,
  ShieldAlert,
  Info,
  Lock,
  ChevronRight,
  Shield,
  Layers,
} from 'lucide-react';

export const UsersAccess: React.FC = () => {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [showModal, setShowModal] = useState(false);

  // Compute allowed downward roles based on logged-in user
  const callerRole = (currentUser?.role || 'Article Trainee') as UserRole;
  const visibleRoles = getVisibleSubordinateRoles(callerRole);

  // Form states
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('Audit@12345');
  const [role, setRole] = useState<UserRole>(visibleRoles[0] || 'Article Trainee');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (visibleRoles.length > 0 && !visibleRoles.includes(role)) {
      setRole(visibleRoles[0]);
    }
  }, [callerRole]);

  const { data: users, isLoading } = useQuery<UserDTO[]>({
    queryKey: ['users'],
    queryFn: async () => {
      const res = await api.get('/users');
      return res.data.data;
    },
  });

  const createUserMutation = useMutation({
    mutationFn: async (payload: any) => {
      const res = await api.post('/users', payload);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardMetrics'] });
      setShowModal(false);
      setName('');
      setEmail('');
      setPassword('Audit@12345');
      setRole(visibleRoles[0] || 'Article Trainee');
      setErrorMsg(null);
    },
    onError: (err: any) => {
      setErrorMsg(err.response?.data?.error || 'Failed to create user');
    },
  });

  const toggleUserActiveMutation = useMutation({
    mutationFn: async ({ id, is_active }: { id: number; is_active: boolean }) => {
      const res = await api.put(`/users/${id}`, { is_active });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardMetrics'] });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    createUserMutation.mutate({ name, email, password, role });
  };

  const filteredUsers = (users || []).filter((u) => {
    const matchesSearch =
      u.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      u.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
      u.login_id.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesRole = roleFilter === 'ALL' || u.role === roleFilter;
    return matchesSearch && matchesRole;
  });

  const canCreateAccounts = STAFF_MANAGER_ROLES.includes(callerRole);

  const getRoleBadgeStyle = (r: UserRole) => {
    switch (r) {
      case 'Super Admin':
        return 'bg-purple-100 text-purple-800 border-purple-200';
      case 'Admin':
        return 'bg-blue-100 text-blue-800 border-blue-200';
      case 'Partner':
        return 'bg-emerald-100 text-emerald-800 border-emerald-200';
      case 'Quality Partner':
        return 'bg-teal-100 text-teal-800 border-teal-200';
      case 'Manager':
        return 'bg-indigo-100 text-indigo-800 border-indigo-200';
      case 'Senior':
        return 'bg-amber-100 text-amber-800 border-amber-200';
      case 'Article Trainee':
        return 'bg-slate-100 text-slate-800 border-slate-200';
      default:
        return 'bg-slate-100 text-slate-800 border-slate-200';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Users & Access
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            User management, role assignment, and access control.
          </p>
        </div>

        {canCreateAccounts && (
          <button
            onClick={() => setShowModal(true)}
            className="inline-flex items-center space-x-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium shadow-sm transition"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add New Staff</span>
          </button>
        )}
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search by name or email..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex items-center space-x-2 w-full sm:w-auto">
          <Filter className="w-3.5 h-3.5 text-slate-400" />
          <span className="text-xs text-slate-500 font-medium">Filter Role:</span>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="text-xs rounded-lg border border-slate-300 py-1.5 px-2.5 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="ALL">
              All Visible Roles ({users?.length || 0})
            </option>
            {visibleRoles.map((r) => (
              <option key={r} value={r}>
                {r} ({users?.filter((u) => u.role === r).length || 0})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Users Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-clip">
        <ScrollTable>
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold uppercase tracking-wider">
              <tr>
                <th className="px-6 py-3">Staff</th>
                <th className="px-6 py-3">Designation</th>
                <th className="px-6 py-3">Status</th>
                <th className="px-6 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {isLoading ? (
                <tr>
                    <td colSpan={4} className="px-6 py-8 text-center text-slate-500">
                      Loading personnel directory...
                    </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                    <td colSpan={4} className="px-6 py-8 text-center text-slate-500">
                      No users found matching your filter criteria.
                    </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const isSelf = u.user_id === currentUser?.user_id;
                  const canManageThisUser =
                    canCreateAccounts &&
                    !isSelf &&
                    (callerRole === 'Super Admin' || visibleRoles.includes(u.role));

                  return (
                    <tr key={u.user_id} className="hover:bg-slate-50/80 transition">
                      <td className="px-6 py-3.5">
                        <div className="flex items-center space-x-3">
                          <div className="w-8 h-8 rounded-full bg-slate-800 text-white flex items-center justify-center font-medium text-xs">
                            {u.name.charAt(0)}
                          </div>
                          <div>
                            <div className="font-semibold text-slate-900 flex items-center space-x-1.5">
                              <span>{u.name}</span>
                              {isSelf && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] bg-slate-200 text-slate-700 font-normal">
                                  You
                                </span>
                              )}
                            </div>
                            <div className="text-slate-500 text-[11px]">{u.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-3.5 whitespace-nowrap">
                        <span className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-bold ${getRoleBadgeStyle(u.role)}`}>
                          {u.role}
                        </span>
                      </td>
                      <td className="px-6 py-3.5">
                        {u.is_active !== false ? (
                          <span className="inline-flex items-center text-emerald-600 font-medium">
                            <CheckCircle className="w-3.5 h-3.5 mr-1" /> Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center text-red-600 font-medium">
                            <XCircle className="w-3.5 h-3.5 mr-1" /> Terminated
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3.5 text-right">
                        {canManageThisUser ? (
                          <button
                            onClick={() =>
                              toggleUserActiveMutation.mutate({
                                id: u.user_id,
                                is_active: u.is_active === false ? true : false,
                              })
                            }
                            className={`text-xs px-2.5 py-1 rounded transition font-medium ${u.is_active === false
                              ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              : 'bg-red-50 text-red-700 hover:bg-red-100'
                              }`}
                          >
                            {u.is_active === false ? 'Reinstate' : 'Terminate'}
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">Protected</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </ScrollTable>
      </div>

      {/* RBAC Permission Authority Matrix */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
        <div className="flex items-center space-x-2 mb-4">
          <KeyRound className="w-4 h-4 text-blue-600" />
          <h2 className="text-sm font-semibold text-slate-900 uppercase tracking-wider">
            RBAC Permission Authority Matrix
          </h2>
        </div>
        <ScrollTable>
          <table className="min-w-full text-xs text-left divide-y divide-slate-200">
            <thead className="bg-slate-50 text-slate-500 font-semibold">
              <tr>
                <th className="py-2.5 px-3">Role Tier</th>
                <th className="py-2.5 px-3">Subordinate Management</th>
                <th className="py-2.5 px-3">Client Management</th>
                <th className="py-2.5 px-3">Create Engagement</th>
                <th className="py-2.5 px-3">Execute Checklists</th>
                <th className="py-2.5 px-3">Review / Query Sheet</th>
                <th className="py-2.5 px-3">Partner Information</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {[
                { r: 'Super Admin', tier: 1, color: 'text-purple-700', cells: ['Yes (All Roles)', 'Yes', 'Yes', 'Yes', 'Yes', 'Yes'] },
                { r: 'Admin', tier: 2, color: 'text-blue-700', cells: ['Yes (Partner and below)', 'Yes', 'Yes', 'Yes', 'Yes', 'No'] },
                { r: 'Partner', tier: 3, color: 'text-emerald-700', cells: ['Yes (Manager and below)', 'Yes', 'Yes', 'Yes', 'Yes', 'Yes (Signing / Archival / UDIN)'] },
                { r: 'Quality Partner', tier: 3, color: 'text-teal-700', cells: ['No', 'Yes', 'Yes', 'Yes', 'Yes (Quality review)', 'Yes (Signing / Archival / UDIN)'] },
                { r: 'Manager', tier: 4, color: 'text-indigo-700', cells: ['Yes (Senior, Article)', 'Yes', 'Yes (45d max)', 'Yes', 'Yes', 'No'] },
                { r: 'Senior', tier: 5, color: 'text-amber-700', cells: ['No', 'No', 'No', 'Yes', 'Yes (Query Sheet)', 'No'] },
                { r: 'Article Trainee', tier: 6, color: 'text-slate-800', cells: ['No', 'No', 'No', 'Yes', 'View Only', 'No'] },
              ].map((row) => (
                <tr key={row.r} className={callerRole === row.r ? 'bg-blue-50/50 font-semibold' : ''}>
                  <td className={`py-2 px-3 font-semibold ${row.color}`}>
                    {row.r} (Tier {row.tier}) {callerRole === row.r && '★'}
                  </td>
                  {row.cells.map((c, i) => (
                    <td
                      key={i}
                      className={`py-2 px-3 ${c.startsWith('Yes') ? 'text-emerald-600 font-semibold' : 'text-slate-400'}`}
                    >
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
      </div>

      {/* Create User Modal (Strictly limits roles to visible subordinate tiers) */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-md w-full p-6 text-xs">
            <h3 className="text-base font-bold text-slate-900 mb-1">
              {callerRole === 'Super Admin'
                ? 'Provision Firm Personnel Account'
                : callerRole === 'Admin'
                  ? 'Provision Subordinate Staff Account'
                  : 'Provision Team Member Account'}
            </h3>
            <p className="text-slate-500 mb-4">
              {callerRole === 'Super Admin'
                ? 'Create any administrative or audit execution account across the firm.'
                : callerRole === 'Admin'
                  ? 'Create subordinate staff accounts (Partners, Managers, Seniors, Article Trainees). Superior ranks are restricted.'
                  : 'Add Seniors or Article Trainees to your engagement roster.'}
            </p>

            {errorMsg && (
              <div className="mb-4 p-2.5 rounded bg-red-50 text-red-700 border border-red-200">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. John Doe, CA"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Corporate Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="john.doe@agarwal.internal"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Account Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Allowed Subordinate Role
                </label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                >
                  {visibleRoles.map((r) => (
                    <option key={r} value={r}>
                      {r} (Tier {ROLE_HIERARCHY[r] || 5})
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-500 mt-1">
                  Role selection is strictly restricted to roles subordinate to your account.
                </p>
              </div>

              <div className="flex items-center justify-end space-x-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createUserMutation.isPending}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium shadow-sm transition disabled:opacity-50"
                >
                  {createUserMutation.isPending ? 'Provisioning...' : 'Provision Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
