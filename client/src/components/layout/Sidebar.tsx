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
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, allowedRoles: ALL_ROLES },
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

export const Sidebar: React.FC<{ collapsed?: boolean }> = ({ collapsed }) => {
  const { user } = useAuth();
  const items = NAV_ITEMS.filter((item) => !!user?.role && item.allowedRoles.includes(user.role as UserRole));

  const link = (to: string, label: string, Icon: NavItem['icon']) => (
    <NavLink
      key={to}
      to={to}
      title={collapsed ? label : undefined}
      aria-label={label}
      className={({ isActive }) =>
        `flex h-10 items-center gap-3 rounded-lg text-[14px] font-medium transition-colors ${collapsed ? 'justify-center' : 'px-3'} ${
          isActive ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5 hover:text-white'
        }`
      }
    >
      <Icon className="w-[18px] h-[18px] shrink-0" />
      {!collapsed && <span className="truncate">{label}</span>}
    </NavLink>
  );

  return (
    <aside className={`${collapsed ? 'w-16' : 'w-56'} shrink-0 flex flex-col bg-slate-900 transition-[width] duration-150`}>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {items.map((item) => link(item.to, item.label, item.icon))}
      </nav>
      <div className="px-3 py-3 border-t border-white/10">{link('/settings', 'Settings', SettingsIcon)}</div>
    </aside>
  );
};
