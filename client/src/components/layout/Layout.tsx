import React, { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { Navbar } from './Navbar';
import { Sidebar } from './Sidebar';

const PageLoading: React.FC = () => (
  <div className="flex items-center justify-center py-24 text-xs text-slate-500 gap-2">
    <span className="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
    Loading...
  </div>
);

export const Layout: React.FC = () => {
  return (
    <div className="h-screen bg-slate-50 flex flex-col overflow-hidden">
      <Navbar />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar />
        <main className="flex-1 overflow-y-auto p-6 lg:p-8">
          <div className="max-w-7xl mx-auto">
            <Suspense fallback={<PageLoading />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
};
