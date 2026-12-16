import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App, { pageLoaders } from './App';
import { AuthProvider } from './context/AuthContext';
import './index.css';
import { reloadForNewVersion } from './components/ErrorBoundary';

// After a deploy the old page files are gone: Vite reports it here, and one reload picks up the new ones
window.addEventListener('vite:preloadError', (e) => {
  if (reloadForNewVersion()) e.preventDefault();
});

// Start downloading the page being opened while the session check runs
const path = window.location.pathname;
const warm = (p: Promise<unknown>) => p.catch(() => undefined); // the page itself reports a failed load
if (/^\/engagements\/\d+\/checklist\/\d+/.test(path)) warm(pageLoaders.subChecklist());
else if (/^\/engagements\/\d+\/checklist/.test(path)) warm(pageLoaders.checklist());
else if (path.startsWith('/engagements')) warm(pageLoaders.engagements());
else if (path === '/' || path.startsWith('/dashboard')) warm(pageLoaders.dashboard());

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>
);
