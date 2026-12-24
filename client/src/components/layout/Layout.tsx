import React, { Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { ErrorBoundary } from '../ErrorBoundary';
import { LocationPrompt } from '../LocationPrompt';
import { Navbar } from './Navbar';
import { Sidebar } from './Sidebar';

const PageLoading: React.FC = () => (
  <div className="flex items-center justify-center py-24 text-sm text-slate-500 gap-2">
    <span className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
    Loading
  </div>
);

const COLLAPSED_KEY = 'auditflow_sidebar_collapsed';
const WORKSPACE_KEY = 'auditflow_sidebar_collapsed_checklists';

export const Layout: React.FC = () => {
  const { pathname } = useLocation();
  // The checklist pages have a panel of their own, so the menu starts as icons there
  const workspace = /^\/engagements\/\d+\/checklist/.test(pathname);
  const [collapsedAt, setCollapsedAt] = useState(() => ({ page: localStorage.getItem(COLLAPSED_KEY) === '1', workspace: localStorage.getItem(WORKSPACE_KEY) !== '0' }));
  const collapsed = workspace ? collapsedAt.workspace : collapsedAt.page;
  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [pathname]);

  // One menu button: hides the labels on a wide screen, opens the menu on a small one
  const toggleMenu = () => {
    if (window.matchMedia('(min-width: 1024px)').matches) {
      localStorage.setItem(workspace ? WORKSPACE_KEY : COLLAPSED_KEY, collapsed ? '0' : '1');
      setCollapsedAt((c) => ({ ...c, [workspace ? 'workspace' : 'page']: !collapsed }));
    } else setDrawer((d) => !d);
  };

  return (
    <div className="h-screen bg-slate-50 flex flex-col overflow-hidden">
      <Navbar onMenu={toggleMenu} />
      <LocationPrompt />
      <div className="flex flex-1 overflow-hidden">
        <div className="hidden lg:flex">
          <Sidebar collapsed={collapsed} />
        </div>
        {drawer && (
          <div className="lg:hidden fixed inset-0 top-14 z-40 flex">
            <Sidebar />
            <div className="flex-1 bg-slate-900/40" onClick={() => setDrawer(false)} />
          </div>
        )}
        <main className="flex-1 min-w-0 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
          <div className="max-w-[1680px] mx-auto">
            {/* A page that fails keeps the sidebar and navbar usable; moving to another page clears it */}
            <ErrorBoundary resetKey={pathname}>
              <Suspense fallback={<PageLoading />}>
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>
    </div>
  );
};
