import type { UserRole } from "./roles";

export type ManagedUser = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
};
