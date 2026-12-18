/**
 * Permission catalogue shared by server and client code (no database imports).
 * A permission is a module + action pair. Custom permissions are stored in
 * role_permissions; the server checks them on every authorized operation.
 */

export const PERMISSION_ACTIONS = ["view", "create", "edit", "delete", "approve", "export", "manage"] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number] | "view_all";

export type PermissionModule =
  | "dashboard"
  | "vehicles"
  | "titles"
  | "transfers"
  | "customers"
  | "dealers"
  | "bmv"
  | "documents"
  | "timesheets"
  | "earnings"
  | "payments"
  | "expenses"
  | "weekly_summary"
  | "reports"
  | "users"
  | "administration"
  | "compensation";

export type PermissionModuleDef = {
  key: PermissionModule;
  label: string;
  actions: PermissionAction[];
};

/** Actions in this list are kept on the role/permission tables even though
 * they are not shown as a standard action. `view_all` lets a role see other
 * employees' private compensation data (earnings, payments). */
export const VIEW_ALL_ACTION = "view_all";

export const PERMISSION_MODULES: PermissionModuleDef[] = [
  { key: "dashboard", label: "Dashboard", actions: ["view"] },
  { key: "vehicles", label: "Vehicles", actions: ["view", "create", "edit", "delete", "export"] },
  { key: "titles", label: "Titles", actions: ["view", "create", "edit", "delete", "approve", "export"] },
  { key: "transfers", label: "Customer Title Transfers", actions: ["view", "create", "edit", "delete", "approve", "export"] },
  { key: "customers", label: "Customers", actions: ["view", "create", "edit", "delete", "export"] },
  { key: "dealers", label: "Dealers", actions: ["view", "create", "edit", "delete", "export"] },
  { key: "bmv", label: "BMV Document Center", actions: ["view", "create", "edit", "delete", "manage"] },
  { key: "documents", label: "Documents", actions: ["view", "create", "edit", "delete", "export"] },
  { key: "timesheets", label: "Timesheets", actions: ["view", "create", "edit", "approve", "export", "manage"] },
  { key: "earnings", label: "Earnings", actions: ["view", "edit", "export", "manage", "view_all"] },
  { key: "payments", label: "Payments", actions: ["view", "create", "edit", "approve", "export", "view_all"] },
  { key: "expenses", label: "Expenses", actions: ["view", "create", "edit", "delete", "approve", "export"] },
  { key: "weekly_summary", label: "Weekly Summary", actions: ["view", "create", "edit", "approve", "export"] },
  { key: "reports", label: "Reports", actions: ["view", "export"] },
  { key: "users", label: "Users", actions: ["view", "create", "edit", "delete", "manage"] },
  { key: "administration", label: "Administration", actions: ["view", "edit", "manage"] },
  { key: "compensation", label: "Compensation Settings", actions: ["view", "edit", "approve", "manage"] },
];

export type PermissionKey = `${string}:${string}`;

export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSION_MODULES.flatMap((module) =>
  module.actions.map((action) => `${module.key}:${action}` as PermissionKey),
);

/**
 * Default permissions for the six initial roles. Master Administrator has
 * every permission and cannot be reduced. Dealership Administrator, Manager,
 * Title Processor, Sales / Office and Employee are least-privilege defaults that
 * an administrator may extend with custom combinations.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<string, string[]> = {
  master_admin: ["*"],
  admin: [
    "dashboard:view",
    "vehicles:view", "vehicles:create", "vehicles:edit", "vehicles:delete", "vehicles:export",
    "titles:view", "titles:create", "titles:edit", "titles:delete", "titles:export",
    "transfers:view", "transfers:create", "transfers:edit", "transfers:delete", "transfers:export",
    "customers:view", "customers:create", "customers:edit", "customers:delete", "customers:export",
    "dealers:view", "dealers:create", "dealers:edit", "dealers:delete", "dealers:export",
    "bmv:view", "bmv:create", "bmv:edit", "bmv:delete", "bmv:manage",
    "documents:view", "documents:create", "documents:edit", "documents:delete", "documents:export",
    "timesheets:approve", "timesheets:export", "timesheets:manage",
    "expenses:view", "expenses:create", "expenses:edit", "expenses:delete", "expenses:approve", "expenses:export",
    "weekly_summary:approve", "weekly_summary:export",
    "reports:view", "reports:export",
    "users:view", "users:create", "users:edit",
    "administration:view", "administration:edit",
  ],
  manager: [
    "dashboard:view",
    "vehicles:view", "vehicles:create", "vehicles:edit", "vehicles:export",
    "titles:view", "titles:create", "titles:edit", "titles:export",
    "transfers:view", "transfers:create", "transfers:edit", "transfers:export",
    "customers:view", "customers:create", "customers:edit", "customers:export",
    "dealers:view", "dealers:create", "dealers:edit",
    "bmv:view", "bmv:create", "bmv:edit",
    "documents:view", "documents:create", "documents:edit", "documents:export",
    "timesheets:approve",
    "expenses:view", "expenses:create", "expenses:edit",
    "weekly_summary:approve",
    "reports:view",
  ],
  title_processor: [
    "dashboard:view",
    "vehicles:view", "vehicles:create", "vehicles:edit",
    "titles:view", "titles:create", "titles:edit",
    "transfers:view", "transfers:create", "transfers:edit",
    "customers:view",
    "dealers:view",
    "bmv:view", "bmv:create", "bmv:edit",
    "documents:view", "documents:create", "documents:edit", "documents:export",
    "expenses:view", "expenses:create",
  ],
  sales_office: [
    "dashboard:view",
    "vehicles:view",
    "titles:view",
    "transfers:view",
    "customers:view", "customers:create", "customers:edit",
    "dealers:view",
    "documents:view", "documents:create",
  ],
  user: ["dashboard:view"],
};

/** Every role gets its own private area. These permissions are never disabled. */
export const IMPLICIT_SELF_PERMISSIONS: PermissionKey[] = [
  "timesheets:view",
  "timesheets:create",
  "timesheets:edit",
  "earnings:view",
  "payments:view",
  "weekly_summary:view",
  "weekly_summary:create",
  "weekly_summary:edit",
  "expenses:view",
  "expenses:create",
];

export function permissionKey(module: string, action: string): PermissionKey {
  return `${module}:${action}`;
}

export function parsePermissionKey(key: string): { module: string; action: string } | null {
  const [module, action, extra] = key.split(":");
  if (!module || !action || extra !== undefined) return null;
  return { module, action };
}

export const PERMISSION_LABELS: Record<string, Record<string, string>> = {
  timesheets: {
    view: "View own timesheet",
    create: "Create own time entries",
    edit: "Edit own time entries",
    approve: "Review and approve employee timesheets",
    export: "Export employee timesheets",
    manage: "Correct or delete any timesheet entry",
  },
  earnings: {
    view: "View own earnings",
    [VIEW_ALL_ACTION]: "View all employee earnings",
    edit: "Correct title earnings attribution",
    export: "Export earnings",
    manage: "Manage per-title earnings and reconciliation",
  },
  payments: {
    view: "View own payments",
    [VIEW_ALL_ACTION]: "View all employee payments",
    create: "Record payments received",
    edit: "Correct or void payments",
    approve: "Void payments",
    export: "Export payments",
  },
};
