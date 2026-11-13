import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Sidebar } from './components/Layout/Sidebar';
import { RoleProvider } from './context/RoleContext';
import { LossTheftPage } from './pages/LossTheftPage';
import { ManagePage } from './pages/ManagePage';
import { ResultsPage } from './pages/ResultsPage';
import { SimulatePage } from './pages/SimulatePage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: false, retry: 1 },
  },
});

export const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <RoleProvider>
        <BrowserRouter>
          <div className="flex min-h-screen" style={{ background: 'var(--bg-main)' }}>
            <Sidebar />
            <main className="min-w-0 flex-1 overflow-x-hidden px-6 py-5">
              <Routes>
                <Route path="/" element={<Navigate to="/simulate" replace />} />
                <Route path="/simulate" element={<SimulatePage />} />
                <Route path="/manage" element={<ManagePage />} />
                <Route path="/loss-theft" element={<LossTheftPage />} />
                <Route path="/results" element={<ResultsPage />} />
              </Routes>
            </main>
          </div>
        </BrowserRouter>
      </RoleProvider>
    </QueryClientProvider>
  );
};

export default App;
