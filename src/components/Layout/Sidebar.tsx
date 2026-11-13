import React from 'react';
import { NavLink } from 'react-router-dom';
import { Activity, BarChart3, Flame, LayoutDashboard, Shield } from 'lucide-react';
import { useRole } from '../../context/RoleContext';
import type { OperatorRole } from '../../types/api';

const NAV_ITEMS = [
  { to: '/simulate', label: 'Simulation Center', icon: Activity, roles: ['Operator', 'Planner'] },
  { to: '/manage', label: 'Manager Dashboard', icon: LayoutDashboard, roles: ['Planner', 'Operator'] },
  { to: '/loss-theft', label: 'Loss & Theft', icon: Flame, roles: ['Loss Analyst', 'Planner'] },
  { to: '/results', label: 'Results & Benchmarks', icon: BarChart3, roles: ['Operator', 'Planner', 'Loss Analyst'] },
];

const ROLES: OperatorRole[] = ['Operator', 'Planner', 'Loss Analyst'];

export const Sidebar: React.FC = () => {
  const { role, setRole } = useRole();

  return (
    <aside
      className="flex w-64 shrink-0 flex-col justify-between px-4 py-5"
      style={{
        background: 'var(--bg-sidebar)',
        borderRight: '1px solid var(--border-subtle)',
      }}
    >
      <div>
        <div className="flex items-center gap-2.5 px-2 pb-5">
          <Shield size={22} color="#38bdf8" className="shrink-0" />
          <div>
            <div className="text-base font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              CascadeGuard
            </div>
            <div className="cg-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
              400 kV Grid Console
            </div>
          </div>
        </div>

        <div className="mb-5 pb-4" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
          <label className="block">
            <span className="cg-metric-label block">Active Role</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as OperatorRole)}
              className="cg-select w-full"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        </div>

        <nav className="flex flex-col gap-1.5" aria-label="Primary Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const recommended = item.roles.includes(role);
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm whitespace-nowrap shrink-0 transition-colors ${
                    isActive ? 'font-semibold' : 'font-medium'
                  }`
                }
                style={({ isActive }) => ({
                  color: isActive ? '#f8fafc' : recommended ? '#cbd5e1' : '#64748b',
                  background: isActive ? 'rgba(56, 189, 248, 0.12)' : 'transparent',
                  border: isActive
                    ? '1px solid rgba(56, 189, 248, 0.32)'
                    : '1px solid transparent',
                })}
              >
                <Icon size={16} className="shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>

      <div
        className="pt-3 text-xs"
        style={{
          color: 'var(--text-muted)',
          borderTop: '1px solid var(--border-subtle)',
        }}
      >
        Sharavathi–Bengaluru 400 kV · Advisory Only
      </div>
    </aside>
  );
};
