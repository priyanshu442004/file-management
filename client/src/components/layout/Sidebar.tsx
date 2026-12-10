import React from 'react';
import { NavLink, matchPath, useLocation } from 'react-router-dom';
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

const PAGE_NAMES: [string, string][] = [
  ['/dashboard', 'Overview'],
  ['/staff', 'Staff'],
  ['/clients', 'Clients'],
  ['/engagements', 'Audit Engagements'],
  ['/working-papers', 'Working Papers'],
  ['/audit-trail', 'Audit Trail'],
  ['/settings', 'My Profile & Workspace'],
];

/**
 * What the user is working on: the open checklist (and its engagement), or the current page.
 * Uses the same queries as the checklist pages, so it costs no extra requests.
 */
const useCurrentWork = (): { label: string; title: string; subtitle?: string } => {
  const { pathname, search } = useLocation();
  const sub = matchPath('/engagements/:engagementId/checklist/:workingId', pathname);
  const list = matchPath('/engagements/:engagementId/checklist', pathname);
  const engagementId = Number((sub || list)?.params.engagementId) || 0;
  const workingId = Number(sub?.params.workingId) || 0;

  const { data: engagement } = useQuery<any>({
    queryKey: ['engagement', engagementId],
    queryFn: async () => (await api.get(`/engagements/${engagementId}`)).data.data,
    enabled: !!engagementId && !workingId,
  });
  const { data: detail } = useQuery<any>({
    queryKey: ['workingItemDetail', workingId],
    queryFn: async () => (await api.get(`/working-items/${workingId}/detail`)).data.data,
    enabled: !!workingId,
  });

  if (workingId) {
    if (!detail) return { label: 'Working On', title: 'Loading checklist...' };
    const folderId = Number(new URLSearchParams(search).get('f')) || 0;
    const folder = folderId ? (detail.sub_items || []).find((x: any) => x.sub_id === folderId) : null;
    const ref = detail.checklist_item?.item_ref;
    const name = detail.heading || detail.checklist_item?.procedure || '';
    return {
      label: 'Working On',
      title: `${ref ? `Ref ${ref} — ` : ''}${name}${folder ? ` › ${folder.description}` : ''}`,
      subtitle: [detail.engagement?.client?.client_name, detail.engagement?.audit_type?.audit_name].filter(Boolean).join(' — '),
    };
  }
  if (engagementId) {
    return {
      label: 'Working On',
      title: engagement ? `${engagement.client?.client_name} — Checklist` : 'Loading checklist...',
      subtitle: engagement?.audit_type?.audit_name,
    };
  }
  const page = PAGE_NAMES.find(([p]) => pathname === p || pathname.startsWith(`${p}/`));
  return { label: 'Current Page', title: page ? page[1] : 'Overview' };
};

export const Sidebar: React.FC = () => {
  const { user, logout } = useAuth();
  const current = useCurrentWork();

  const items = NAV_ITEMS.filter((item) => !!user?.role && item.allowedRoles.includes(user.role as UserRole));

  const linkClass = (isActive: boolean) =>
    `flex items-center space-x-3 px-3 py-2.5 rounded-lg text-xs font-medium transition ${
      isActive ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
    }`;

  return (
    <aside className="w-64 bg-slate-900 text-slate-300 flex flex-col shrink-0 h-[calc(100vh-3rem)] sticky top-12 border-r border-slate-800">
      <div className="p-4 border-b border-slate-800 shrink-0">
        <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-1">{current.label}</div>
        <div className="text-xs font-medium text-slate-200 flex items-start gap-2 min-w-0">
          <span className="w-2 h-2 mt-1 rounded-full bg-emerald-400 animate-pulse shrink-0"></span>
          <span className="min-w-0">
            <span className="block truncate" title={current.title}>
              {current.title}
            </span>
            {current.subtitle && (
              <span className="block truncate text-[10px] text-slate-400 font-normal" title={current.subtitle}>
                {current.subtitle}
              </span>
            )}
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
