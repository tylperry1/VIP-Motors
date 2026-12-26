/**
 * Permission-aware navigation model shared by the sidebar, mobile bottom nav
 * and dashboard quick actions. No database imports: safe for client bundles.
 */

export type NavIconKey =
  | "dashboard"
  | "car"
  | "users"
  | "file"
  | "pin"
  | "clock"
  | "calendar"
  | "receipt"
  | "send"
  | "settings"
  | "trash"
  | "scan";

export type NavItem = {
  href: string;
  label: string;
  icon: NavIconKey;
  exact?: boolean;
  children?: NavItem[];
};

export type NavGroup = {
  key: "home" | "directory" | "operations" | "my-work" | "business-management" | "administration";
  label: string;
  items: NavItem[];
};

export type QuickAction = {
  label: string;
  href: string;
  icon: NavIconKey;
  kind?: "scan";
};

function can(permissions: string[], key: string): boolean {
  return permissions.includes("*") || permissions.includes(key);
}

function canAny(permissions: string[], keys: string[]): boolean {
  return keys.some((key) => can(permissions, key));
}

/**
 * True only for Master Admin and Title Processors. Title-processing
 * compensation is never shown to other employees, who receive hourly earnings.
 */
export function canAccessTitleCompensationRole(role: string | null | undefined): boolean {
  return role === "master_admin" || role === "title_processor";
}

export function buildNavigation(permissions: string[]): NavGroup[] {
  const perms = permissions ?? [];
  const isAdmin =
    can(perms, "users:manage") || can(perms, "administration:manage") || can(perms, "administration:edit");
  const canSeeUsers = can(perms, "users:view") || isAdmin;
  const canSeeTitleWorkspace = can(perms, "vehicles:view") || can(perms, "titles:view");
  const canSeeBusinessExpenses = canAny(perms, [
    "expenses:approve",
    "expenses:edit",
    "expenses:delete",
    "expenses:manage",
    "expenses:export",
  ]);

  const settingsChildren: NavItem[] = [
    ...(isAdmin
      ? [
          { href: "/settings/locations", label: "Dealership Locations", icon: "pin" as const },
          { href: "/settings/tag-rules", label: "Tag Rules & Deadlines", icon: "clock" as const },
          { href: "/settings/recently-deleted", label: "Recently Deleted", icon: "trash" as const },
          { href: "/settings/admin", label: "Administration Security", icon: "settings" as const },
        ]
      : []),
    ...(can(perms, "administration:manage")
      ? [{ href: "/settings/admin/insurance", label: "Insurance Configuration", icon: "car" as const }]
      : []),
    ...(can(perms, "*")
      ? [{ href: "/admin/email", label: "Email Template Library", icon: "send" as const }]
      : []),
  ];

  const canSeeDirectory = canAny(perms, [
    "customers:view",
    "dealers:view",
    "bmv:view",
    "administration:view",
    "administration:manage",
  ]);
  const directoryItems: NavItem[] = [
    ...(canSeeDirectory ? [{ href: "/directory", label: "All Records", icon: "users" as const, exact: true }] : []),
    ...(can(perms, "customers:view")
      ? [
          { href: "/directory/customers", label: "Customers", icon: "users" as const },
          { href: "/directory/contacts", label: "Contacts", icon: "users" as const },
        ]
      : []),
    ...(can(perms, "dealers:view") ? [{ href: "/directory/dealers", label: "Dealers", icon: "users" as const }] : []),
    ...(can(perms, "bmv:view") ? [{ href: "/directory/bmv-offices", label: "BMV Offices", icon: "pin" as const }] : []),
    ...(can(perms, "administration:view") || can(perms, "administration:manage")
      ? [{ href: "/directory/locations", label: "Locations", icon: "pin" as const }]
      : []),
  ];

  const groups: NavGroup[] = [
    {
      key: "home",
      label: "HOME",
      items: can(perms, "dashboard:view") || can(perms, "*")
        ? [{ href: "/dashboard", label: "Dashboard", icon: "dashboard", exact: true }]
        : [{ href: "/dashboard", label: "Dashboard", icon: "dashboard", exact: true }],
    },
    ...(directoryItems.length > 0
      ? [{ key: "directory" as const, label: "DIRECTORY", items: directoryItems }]
      : []),
    {
      key: "operations",
      label: "OPERATIONS",
      items: [
        ...(canSeeTitleWorkspace
          ? [{ href: "/vehicles", label: "Vehicles & Titles", icon: "car" as const }]
          : []),
        ...(can(perms, "bmv:view") ? [{ href: "/bmv-documents", label: "BMV Documents", icon: "file" as const }] : []),
        ...(canAny(perms, ["documents:view", "vehicles:view"])
          ? [{ href: "/forms", label: "Form Center", icon: "file" as const }]
          : []),
      ],
    },
    {
      key: "my-work",
      label: "MY WORK",
      items: [
        ...(can(perms, "timesheets:view") ? [{ href: "/timesheet", label: "Time Clock", icon: "clock" as const }] : []),
        ...(can(perms, "weekly_summary:view")
          ? [{ href: "/weekly-summary", label: "Weekly Summary", icon: "calendar" as const }]
          : []),
        ...(can(perms, "earnings:view")
          ? [{ href: "/earnings", label: "My Earnings & Pay", icon: "receipt" as const }]
          : []),
        ...(can(perms, "expenses:view")
          ? [{ href: "/expenses?mine=1", label: "My Expenses", icon: "receipt" as const }]
          : []),
      ],
    },
    {
      key: "business-management",
      label: "BUSINESS MANAGEMENT",
      items: [
        ...(can(perms, "expenses:view") && canSeeBusinessExpenses
          ? [{ href: "/expenses", label: "Expenses", icon: "receipt" as const }]
          : []),
        ...(can(perms, "reports:view") || can(perms, "weekly_summary:approve") || can(perms, "earnings:manage")
          ? [{ href: "/weekly-summary/reports", label: "Reports", icon: "calendar" as const }]
          : []),
      ],
    },
    {
      key: "administration",
      label: "ADMINISTRATION",
      items: [
        ...(canSeeUsers
          ? [{ href: "/settings/admin/users", label: "User Management", icon: "users" as const }]
          : []),
        ...(can(perms, "administration:view") || can(perms, "*")
          ? [{ href: "/settings/admin/email", label: "Email & Notifications", icon: "send" as const }]
          : []),
        ...(can(perms, "administration:manage")
          ? [{ href: "/settings/admin/system-health", label: "System Health", icon: "clock" as const }]
          : []),
        {
          href: "/settings/account",
          label: "Settings",
          icon: "settings",
          exact: true,
          ...(settingsChildren.length > 0 ? { children: settingsChildren } : {}),
        },
      ],
    },
  ];

  return groups.filter((group) => group.items.length > 0);
}

export function isNavHrefActive(pathname: string, href: string, exact = false): boolean {
  const path = href.split("?")[0];
  if (exact) return pathname === path;
  return pathname === path || pathname.startsWith(`${path}/`);
}

export type MobilePrimaryItem = {
  href: string;
  label: string;
  shortLabel?: string;
  icon: NavIconKey;
  exact?: boolean;
};

/** Fixed five-slot mobile bottom navigation. Unauthorized slots fall back to an authorized personal module. */
export function buildMobilePrimary(permissions: string[]): MobilePrimaryItem[] {
  const perms = permissions ?? [];
  const canVehicles = can(perms, "vehicles:view") || can(perms, "titles:view");
  const canCustomers = can(perms, "customers:view");
  return [
    { href: "/dashboard", label: "Dashboard", icon: "dashboard", exact: true },
    canVehicles
      ? { href: "/vehicles", label: "Vehicles & Titles", shortLabel: "Vehicles", icon: "car" }
      : { href: "/weekly-summary", label: "Weekly Summary", shortLabel: "Weekly", icon: "calendar" },
    canCustomers
      ? { href: "/customers", label: "Customers", icon: "users" }
      : { href: "/earnings", label: "My Earnings & Pay", shortLabel: "Earnings", icon: "receipt" },
    { href: "/timesheet", label: "Time Clock", icon: "clock" },
  ];
}

export function buildQuickActions(permissions: string[]): QuickAction[] {
  const perms = permissions ?? [];
  const actions: Array<QuickAction | null> = [
    can(perms, "vehicles:view")
      ? { label: "Scan QR Code", href: "#scan-qr", icon: "scan" as const, kind: "scan" as const }
      : null,
    can(perms, "vehicles:create")
      ? { label: "Add Vehicle", href: "/vehicles/new", icon: "car" as const }
      : null,
    can(perms, "titles:create") || can(perms, "titles:edit")
      ? { label: "New Title Transaction", href: "/vehicles?view=all_title_transactions", icon: "file" as const }
      : null,
    can(perms, "customers:create")
      ? { label: "Add Customer", href: "/customers?new=1", icon: "users" as const }
      : null,
    can(perms, "titles:edit")
      ? { label: "Record Title Movement", href: "/vehicles?unverifiedLocation=1", icon: "pin" as const }
      : null,
    can(perms, "titles:edit") || can(perms, "bmv:edit")
      ? { label: "Record BMV Submission", href: "/vehicles?processingStatus=ready_for_bmv", icon: "send" as const }
      : null,
    can(perms, "expenses:create")
      ? { label: "Add Expense", href: "/expenses/new", icon: "receipt" as const }
      : null,
  ];
  return actions.filter((item): item is QuickAction => item !== null);
}
