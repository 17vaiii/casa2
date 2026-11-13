import React, { createContext, useContext, useState } from 'react';
import type { OperatorRole } from '../types/api';

interface RoleContextValue {
  role: OperatorRole;
  setRole: (role: OperatorRole) => void;
}

const STORAGE_KEY = 'cascadeguard_role';
const RoleContext = createContext<RoleContextValue | undefined>(undefined);

export const RoleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [role, setRoleState] = useState<OperatorRole>(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'Operator' || saved === 'Planner' || saved === 'Loss Analyst') {
      return saved;
    }
    return 'Operator';
  });

  const setRole = (next: OperatorRole) => {
    setRoleState(next);
    localStorage.setItem(STORAGE_KEY, next);
  };

  return <RoleContext.Provider value={{ role, setRole }}>{children}</RoleContext.Provider>;
};

export function useRole(): RoleContextValue {
  const ctx = useContext(RoleContext);
  if (!ctx) throw new Error('useRole must be used within RoleProvider');
  return ctx;
}
