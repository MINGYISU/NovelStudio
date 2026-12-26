import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App.tsx';
import './stores/appearance.ts';
import './stores/locale.ts';
import { createWindowAgent } from './features/automation/window-agent.ts';
import { flushForExport } from './features/settings/export-guard.tsx';
import { startServerConnection } from './stores/server-connection.ts';
import './styles/tokens.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, staleTime: 5_000 } },
});

// Before the server stops, every window sends what it has not saved yet (SRV-02).
startServerConnection(() => void flushForExport(true), createWindowAgent(queryClient));

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
