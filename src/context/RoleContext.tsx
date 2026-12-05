// src/context/RoleContext.tsx
import { createContext, useContext, useState, ReactNode } from "react";

export type UserRole = "Operator" | "Planner" | "Loss Analyst";

interface RoleContextValue {
  role: UserRole;
  setRole: (role: UserRole) => void;
}

const RoleContext = createContext<RoleContextValue | undefined>(undefined);

export function RoleProvider({ children }: { children: ReactNode }) {
  const [role, setRole] = useState<UserRole>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("cascadeguard-role");
      if (saved === "Operator" || saved === "Planner" || saved === "Loss Analyst") return saved;
    }
    return "Operator";
  });

  const setRoleWithStorage = (newRole: UserRole) => {
    setRole(newRole);
    localStorage.setItem("cascadeguard-role", newRole);
  };

  return (
    <RoleContext.Provider value={{ role, setRole: setRoleWithStorage }}>
      {children}
    </RoleContext.Provider>
  );
}

export function useRole() {
  const context = useContext(RoleContext);
  if (!context) throw new Error("useRole must be used within RoleProvider");
  return context;
}
