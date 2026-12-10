import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App, { pageLoaders } from './App';
import { AuthProvider } from './context/AuthContext';
import './index.css';

// Start downloading the page being opened while the session check runs
const path = window.location.pathname;
if (/^\/engagements\/\d+\/checklist\/\d+/.test(path)) pageLoaders.subChecklist();
else if (/^\/engagements\/\d+\/checklist/.test(path)) pageLoaders.checklist();
else if (path.startsWith('/engagements')) pageLoaders.engagements();
else if (path === '/' || path.startsWith('/dashboard')) pageLoaders.dashboard();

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
