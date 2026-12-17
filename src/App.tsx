// src/App.tsx
import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RoleProvider } from "@context";
import { PageLayout } from "@components/Layout";
import { SimulationControlCenter } from "@pages/SimulationControlCenter";

const ManagerDashboard = lazy(() =>
  import("@pages/ManagerDashboard").then(({ ManagerDashboard }) => ({ default: ManagerDashboard }))
);
const LossTheftAnalytics = lazy(() =>
  import("@pages/LossTheftAnalytics").then(({ LossTheftAnalytics }) => ({ default: LossTheftAnalytics }))
);
const ResultsBenchmarks = lazy(() =>
  import("@pages/ResultsBenchmarks").then(({ ResultsBenchmarks }) => ({ default: ResultsBenchmarks }))
);
const DigitalTwin = lazy(() =>
  import("@pages/DigitalTwin").then(({ DigitalTwin }) => ({ default: DigitalTwin }))
);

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
        <Route path="twin" element={<DigitalTwin />} />
        <Route path="*" element={<Navigate to="/simulate" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <RoleProvider>
          <Suspense
            fallback={
              <p role="status" className="p-6 font-mono text-mono-sm text-dark-on-surface-variant">
                Loading CascadeGuard workbench…
              </p>
            }
          >
            <AppRoutes />
          </Suspense>
        </RoleProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
