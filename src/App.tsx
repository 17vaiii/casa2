// src/App.tsx
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RoleProvider } from "@context";
import { PageLayout } from "@components/layout";
import { SimulationControlCenter } from "@pages/SimulationControlCenter";
import { ManagerDashboard } from "@pages/ManagerDashboard";
import { LossTheftAnalytics } from "@pages/LossTheftAnalytics";
import { ResultsBenchmarks } from "@pages/ResultsBenchmarks";
import "@styles/globals.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<PageLayout />}>
        <Route index element={<Navigate to="/simulate" replace />} />
        <Route path="simulate" element={<SimulationControlCenter />} />
        <Route path="manage" element={<ManagerDashboard />} />
        <Route path="loss-theft" element={<LossTheftAnalytics />} />
        <Route path="results" element={<ResultsBenchmarks />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <RoleProvider>
          <AppRoutes />
        </RoleProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}