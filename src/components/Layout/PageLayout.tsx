import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Outlet, useLocation } from "react-router-dom";
import { health, queryKeys } from "@api/client";
import { destinations, Sidebar } from "./Sidebar";

export function PageLayout() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const connection = useQuery({
    queryKey: queryKeys.health,
    queryFn: health,
    refetchInterval: 15000,
    retry: false,
    staleTime: 10000,
  });

  const connected = !connection.isError && connection.data?.status === "ok";
  const current = destinations.find((item) => item.path === pathname) ?? destinations[0];

  return (
    <div
      className="min-h-screen flex flex-col lg:flex-row"
      onKeyDown={(event) => event.key === "Escape" && setOpen(false)}
    >
      {open && (
        <div
          id="mobile-nav-backdrop"
          className="fixed inset-0 bg-dark-scrim/60 z-40 lg:hidden"
          onClick={() => setOpen(false)}
        />
      )}
      <Sidebar open={open} onNavigate={() => setOpen(false)} />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Compact Top Bar */}
        <header className="h-12 bg-dark-surface-container-low border-b border-dark-outline-variant px-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded bg-dark-surface-container text-dark-on-surface border border-dark-outline-variant"
            >
              <span className="material-symbols-outlined text-body-md" aria-hidden="true">menu</span>
            </button>
            <h1 className="font-headline text-title-md text-dark-on-surface truncate">{current.fullTitle}</h1>
            <span className="hidden sm:inline-flex px-2 py-0.5 rounded bg-dark-surface-container-high text-dark-secondary font-mono text-mono-sm">
              {current.path}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void connection.refetch()}
              title="Click to re-check FastAPI /health"
              className={
                connected
                  ? "inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-dark-surface-container border border-status-normal text-status-normal font-label text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary"
                  : "inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-dark-error-container border border-status-critical text-dark-on-error-container font-label text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary"
              }
            >
              <span className="material-symbols-outlined text-body-sm" aria-hidden="true">dns</span>
              <span>
                {connected
                  ? "FastAPI · Connected"
                  : connection.isPending
                  ? "FastAPI · Checking..."
                  : "FastAPI · Disconnected"}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 flex flex-col min-w-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
