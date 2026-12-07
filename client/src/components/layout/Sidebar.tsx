import React from 'react';
import { NavLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  LayoutDashboard,
  Building2,
  Briefcase,
  FileSpreadsheet,
  Settings as SettingsIcon,
  UsersRound,
  History,
  LogOut,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import api from '../../services/api';
import {
  UserRole,
  ALL_ROLES,
  MANAGEMENT_ROLES,
  STAFF_MANAGER_ROLES,
  AUDIT_TRAIL_ROLES,
} from '@shared/types';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  allowedRoles: UserRole[];
  matchPrefix?: string;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', label: 'Overview', icon: LayoutDashboard, allowedRoles: ALL_ROLES },
  { to: '/staff', label: 'Staff', icon: UsersRound, allowedRoles: STAFF_MANAGER_ROLES },
  { to: '/clients', label: 'Clients', icon: Building2, allowedRoles: MANAGEMENT_ROLES },
  { to: '/engagements', label: 'Audit Engagements', icon: Briefcase, allowedRoles: ALL_ROLES, matchPrefix: '/engagements' },
  { to: '/working-papers', label: 'Working Papers', icon: FileSpreadsheet, allowedRoles: ALL_ROLES },
  { to: '/audit-trail', label: 'Audit Trail', icon: History, allowedRoles: AUDIT_TRAIL_ROLES },
];

export const useWorkspaceSettings = () =>
  useQuery<Record<string, string>>({
    queryKey: ['workspaceSettings'],
    queryFn: async () => (await api.get('/settings/workspace')).data.data,
    staleTime: 5 * 60 * 1000,
  });

export const Sidebar: React.FC = () => {
  const { user, logout } = useAuth();
  const { data: workspace } = useWorkspaceSettings();

  const items = NAV_ITEMS.filter((item) => !!user?.role && item.allowedRoles.includes(user.role as UserRole));

  const linkClass = (isActive: boolean) =>
    `flex items-center space-x-3 px-3 py-2.5 rounded-lg text-xs font-medium transition ${
      isActive ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
    }`;

  return (
    <aside className="w-64 bg-slate-900 text-slate-300 flex flex-col shrink-0 h-[calc(100vh-3rem)] sticky top-12 border-r border-slate-800">
      <div className="p-4 border-b border-slate-800 shrink-0">
        <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1">
          Active Workspace
        </div>
        <div className="text-xs font-medium text-slate-200 flex items-center space-x-2 truncate">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0"></span>
          <span className="truncate" title={workspace?.active_workspace}>
            {workspace?.active_workspace || 'Apex Global Q2 Limited Review'}
          </span>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        <div className="px-3 pb-2 text-[10px] uppercase font-bold text-slate-500 tracking-wider">
          Navigation
        </div>
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => linkClass(isActive)}>
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </NavLink>
          );
        })}

        <div className="pt-2 mt-2 border-t border-slate-800/80 space-y-1">
          <div className="px-3 pb-1 pt-1 text-[10px] uppercase font-bold text-slate-500 tracking-wider flex items-center gap-1.5">
            <SettingsIcon className="w-3 h-3" /> Settings
          </div>
          <NavLink to="/settings" className={({ isActive }) => linkClass(isActive)}>
            <SettingsIcon className="w-4 h-4 shrink-0" />
            <span className="truncate">My Profile & Workspace</span>
          </NavLink>
        </div>
      </nav>

      <div className="p-3 border-t border-slate-800 shrink-0">
        <button
          type="button"
          onClick={logout}
          className="w-full flex items-center space-x-3 px-3 py-2.5 rounded-lg text-xs font-medium text-slate-400 hover:text-white hover:bg-red-600/80 transition cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span className="truncate">Sign Out</span>
        </button>
      </div>
    </aside>
  );
};
