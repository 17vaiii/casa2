// src/components/layout/Sidebar.tsx
import { useRole } from "@context";
import { useLocation, useNavigate } from "react-router-dom";
import { clsx } from "clsx";

const PAGES = [
  { path: "/simulate", label: "⚡ Simulation Control Center", role: "Operator" as const },
  { path: "/manage", label: "📊 Manager Dashboard", role: "Planner" as const },
  { path: "/loss-theft", label: "🔍 Loss & Theft Analytics", role: "Loss Analyst" as const },
  { path: "/results", label: "📈 Results & Benchmarks", role: "Planner" as const },
] as const;

export function Sidebar() {
  const { role, setRole } = useRole();
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <aside className="sidebar" role="navigation" aria-label="Main navigation">
      <div className="sidebar-title">CascadeGuard · local operations</div>
      <h2>Sharavathi Grid</h2>

      <nav>
        <ul className="nav-list">
          {PAGES.map(page => (
            <li key={page.path}>
              <button
                className={clsx("nav-item", location.pathname === page.path && "active")}
                onClick={() => navigate(page.path)}
                aria-current={location.pathname === page.path ? "page" : undefined}
              >
                {page.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <hr className="nav-divider" />

      <div>
        <label className="form-label">Workspace Role</label>
        <div className="radio-group" role="radiogroup" aria-label="Select role">
          {(["Operator", "Planner", "Loss Analyst"] as const).map(r => (
            <label key={r} className="radio-item">
              <input
                type="radio"
                name="role"
                value={r}
                checked={role === r}
                onChange={() => setRole(r)}
              />
              <span className="radio-label">{r}</span>
            </label>
          ))}
        </div>
      </div>

      <hr className="nav-divider" />

      <div className="sidebar-footer">
        LOCAL MODEL · LOCAL DATA · NO CLOUD SERVICES
      </div>
      <div className="sidebar-footer" style={{ fontSize: "0.65rem" }}>
        Every recommendation is advisory and requires operator review and simulator verification.
      </div>
    </aside>
  );
}