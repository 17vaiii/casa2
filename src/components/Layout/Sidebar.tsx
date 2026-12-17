import { useState } from "react";
import { NavLink } from "react-router-dom";
import { useRole, type UserRole } from "@context";

export const destinations = [
  { path: "/simulate", label: "Simulate", fullTitle: "Simulation Control Center", icon: "hub" },
  { path: "/manage", label: "Manager", fullTitle: "Manager Dashboard", icon: "dashboard" },
  { path: "/loss-theft", label: "Loss & Theft", fullTitle: "Loss & Theft Analytics", icon: "analytics" },
  { path: "/results", label: "Benchmarks", fullTitle: "Results & Benchmarks", icon: "leaderboard" },
  { path: "/twin", label: "Digital Twin", fullTitle: "Digital Twin", icon: "sensors" },
] as const;

const ROLES: UserRole[] = ["Operator", "Planner", "Loss Analyst"];

export function Sidebar({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const { role, setRole } = useRole();
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside
      id="nav-rail"
      className={`fixed lg:static inset-y-0 left-0 z-50 w-56 ${
        collapsed ? "lg:w-16" : "lg:w-56"
      } bg-dark-surface-container-lowest border-r border-dark-outline-variant flex flex-col justify-between min-h-screen shrink-0 ${
        open ? "translate-x-0" : "-translate-x-full"
      } lg:translate-x-0 transition-transform duration-surface-enter ease-surface-enter`}
    >
      <div className="flex flex-col gap-4 p-3">
        {/* Brand */}
        <div className="flex items-center justify-between gap-2 px-2 py-1.5">
          <NavLink
            to="/simulate"
            onClick={onNavigate}
            className="flex items-center gap-2.5 text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary rounded"
          >
            <span className="w-7 h-7 rounded bg-dark-primary-container text-dark-on-primary-container flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-body-md" aria-hidden="true">electric_bolt</span>
            </span>
            <div className={`flex flex-col ${collapsed ? "lg:hidden" : ""}`}>
              <span className="font-headline text-title-sm text-dark-on-surface leading-none">CascadeGuard</span>
              <span className="font-mono text-mono-sm text-dark-outline">SHV–BLR Grid</span>
            </div>
          </NavLink>
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? "Expand navigation rail" : "Collapse navigation rail"}
            className="hidden lg:inline-flex items-center justify-center w-6 h-6 rounded text-dark-on-surface-variant hover:bg-dark-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary"
          >
            <span className="material-symbols-outlined text-body-md" aria-hidden="true">
              {collapsed ? "chevron_right" : "chevron_left"}
            </span>
          </button>
          <button
            type="button"
            onClick={onNavigate}
            aria-label="Close navigation menu"
            className="lg:hidden inline-flex items-center justify-center w-7 h-7 rounded text-dark-on-surface-variant hover:bg-dark-surface-container-high"
          >
            <span className="material-symbols-outlined text-body-md" aria-hidden="true">close</span>
          </button>
        </div>

        {/* Primary Destinations */}
        <nav aria-label="Primary destinations" className="flex flex-col gap-1">
          {destinations.map(({ path, label, icon }) => (
            <NavLink
              key={path}
              to={path}
              onClick={onNavigate}
              className={({ isActive }) =>
                isActive
                  ? "flex items-center gap-2.5 px-2.5 py-2 rounded bg-dark-surface-container-high text-dark-primary border border-dark-outline-variant font-label text-label-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary"
                  : "flex items-center gap-2.5 px-2.5 py-2 rounded text-dark-on-surface-variant hover:bg-dark-surface-container hover:text-dark-on-surface font-label text-label-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary transition-colors duration-state-change"
              }
            >
              <span className="material-symbols-outlined text-body-md shrink-0" aria-hidden="true">{icon}</span>
              <span className={collapsed ? "lg:hidden" : ""}>{label}</span>
            </NavLink>
          ))}
        </nav>
      </div>

      {/* Role Switcher */}
      <div className="p-3 border-t border-dark-outline-variant flex flex-col gap-2">
        <span className={`font-label text-label-sm text-dark-outline px-1 ${collapsed ? "lg:hidden" : ""}`}>
          Role Preset (Local)
        </span>
        <div role="group" aria-label="Role preset" className={`grid grid-cols-1 gap-1 ${collapsed ? "lg:hidden" : ""}`}>
          {ROLES.map((item) => {
            const active = role === item;
            return (
              <button
                key={item}
                type="button"
                onClick={() => setRole(item)}
                className={
                  active
                    ? "flex items-center justify-between px-2.5 py-1.5 rounded text-label-md bg-dark-surface-container-high text-dark-primary border border-dark-primary/40"
                    : "flex items-center justify-between px-2.5 py-1.5 rounded text-label-md text-dark-on-surface-variant hover:bg-dark-surface-container"
                }
              >
                <span>{item}</span>
                {active && <span className="material-symbols-outlined text-body-sm" aria-hidden="true">check</span>}
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
