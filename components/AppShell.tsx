"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { GlobalLocationProvider, GlobalLocationSelector } from "./GlobalLocation";
import { InstallApp } from "./InstallApp";
import { RefreshButton } from "./RefreshButton";
import { Logo } from "./Logo";
import {
  CalendarIcon,
  CarIcon,
  ClockIcon,
  DashboardIcon,
  FileIcon,
  LogoutIcon,
  MapPinIcon,
  MenuIcon,
  ReceiptIcon,
  SendIcon,
  SettingsIcon,
  TrashIcon,
  UserIcon,
  UsersIcon,
  XIcon,
} from "./Icons";
import { initials } from "@/lib/format";
import { roleLabel, type UserRole } from "@/lib/roles";

type ShellUser = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  permissions: string[];
};

type NavItem = {
  href: string;
  label: string;
  icon: ({ className }: { className?: string }) => React.ReactNode;
  exact?: boolean;
};

type NavGroup = {
  key: string;
  label: string;
  items: NavItem[];
};

function can(permissions: string[], key: string): boolean {
  return permissions.includes("*") || permissions.includes(key);
}

const SIDEBAR_KEY = "vip-sidebar-collapsed";
const GROUPS_KEY = "vip-sidebar-group-state";

export function AppShell({
  user,
  initialLocationValue,
  locationOptions,
  children,
}: {
  user: ShellUser;
  initialLocationValue: string;
  locationOptions: { id: string; name: string }[];
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreCloseRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({});
  const [hydratedPrefs, setHydratedPrefs] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_KEY);
      if (saved === "1") setCollapsed(true);
      const savedGroups = window.localStorage.getItem(GROUPS_KEY);
      if (savedGroups) {
        const parsed = JSON.parse(savedGroups) as Record<string, boolean>;
        if (parsed && typeof parsed === "object") setGroupOpen(parsed);
      }
    } catch {
      // Ignore storage failures in private browsing.
    }
    setHydratedPrefs(true);
  }, []);

  useEffect(() => {
    if (!hydratedPrefs) return;
    try {
      window.localStorage.setItem(SIDEBAR_KEY, collapsed ? "1" : "0");
    } catch {
      // Ignore storage failures.
    }
  }, [collapsed, hydratedPrefs]);

  useEffect(() => {
    if (!hydratedPrefs) return;
    try {
      window.localStorage.setItem(GROUPS_KEY, JSON.stringify(groupOpen));
    } catch {
      // Ignore storage failures.
    }
  }, [groupOpen, hydratedPrefs]);

  useEffect(() => {
    setMoreOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!moreOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => moreCloseRef.current?.focus(), 0);
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMoreOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previous;
    };
  }, [moreOpen]);

  async function signOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  const perms = user.permissions ?? [];
  const isAdmin = can(perms, "users:manage") || can(perms, "administration:manage") || can(perms, "administration:edit");
  const canSeeUsers = can(perms, "users:view") || isAdmin;

  const groups: NavGroup[] = [
    {
      key: "operations",
      label: "OPERATIONS",
      items: [
        { href: "/dashboard", label: "Dashboard", icon: DashboardIcon, exact: true },
        ...(can(perms, "vehicles:view") || can(perms, "titles:view")
          ? [{ href: "/vehicles", label: "Vehicles & Titles", icon: CarIcon }]
          : []),
        ...(can(perms, "titles:view") ? [{ href: "/title-records", label: "Title Records", icon: FileIcon }] : []),
        ...(can(perms, "titles:view") ? [{ href: "/insurance", label: "Insurance Total Loss", icon: FileIcon }] : []),
        ...(can(perms, "customers:view") ? [{ href: "/customers", label: "Customers", icon: UsersIcon }] : []),
        ...(can(perms, "transfers:view") ? [{ href: "/transfers", label: "Customer Title Transfers", icon: SendIcon }] : []),
        ...(can(perms, "transfers:view") ? [{ href: "/title-deadlines", label: "Customer Title Deadlines", icon: ClockIcon }] : []),
        ...(can(perms, "bmv:view") ? [{ href: "/bmv-documents", label: "BMV Documents", icon: FileIcon }] : []),
      ],
    },
    {
      key: "employee",
      label: "EMPLOYEE CENTER",
      items: [
        { href: "/timesheet", label: "Time Clock", icon: ClockIcon },
        { href: "/earnings", label: "Earnings & Payroll", icon: ReceiptIcon },
        { href: "/weekly-summary", label: "Weekly Summary", icon: CalendarIcon },
      ],
    },
    {
      key: "business",
      label: "BUSINESS MANAGEMENT",
      items: [
        ...(can(perms, "reports:view") || can(perms, "weekly_summary:approve") || can(perms, "earnings:manage")
          ? [{ href: "/weekly-summary/reports", label: "Reports", icon: CalendarIcon }]
          : []),
        ...(can(perms, "expenses:view") ? [{ href: "/expenses", label: "Expenses", icon: ReceiptIcon }] : []),
        ...(can(perms, "dealers:view") ? [{ href: "/dealers", label: "Dealer Directory", icon: UsersIcon }] : []),
        ...(can(perms, "customers:view") || can(perms, "dealers:view") ? [{ href: "/contacts", label: "All Contacts", icon: UsersIcon }] : []),
        ...(isAdmin ? [{ href: "/settings/bmv-locations", label: "BMV Locations", icon: MapPinIcon }] : []),
      ],
    },
    {
      key: "administration",
      label: "ADMINISTRATION",
      items: [
        ...(canSeeUsers ? [{ href: "/settings/admin/users", label: "User Management", icon: UsersIcon }] : []),
        ...(can(perms, "administration:view") ? [{ href: "/settings/admin/email", label: "Email & Communications", icon: SendIcon }] : []),
        ...(can(perms, "administration:manage") ? [{ href: "/settings/admin/system-health", label: "System Health", icon: ClockIcon }] : []),
        ...(can(perms, "administration:manage") ? [{ href: "/settings/admin/insurance", label: "Insurance Configuration", icon: CarIcon }] : []),
        { href: "/settings/account", label: "Settings", icon: SettingsIcon, exact: true },
        ...(isAdmin
          ? [
              { href: "/settings/locations", label: "Dealership Locations", icon: MapPinIcon },
              { href: "/settings/tag-rules", label: "Tag Rules & Deadlines", icon: ClockIcon },
              { href: "/settings/recently-deleted", label: "Recently Deleted", icon: TrashIcon },
              { href: "/settings/admin", label: "Administration Security", icon: SettingsIcon },
            ]
          : []),
      ],
    },
  ].filter((group) => group.items.length > 0);

  const allItems = groups.flatMap((group) => group.items);
  const mobilePrimary: NavItem[] = [
    { href: "/dashboard", label: "Dashboard", icon: DashboardIcon, exact: true },
    ...(can(perms, "vehicles:view") || can(perms, "titles:view")
      ? [{ href: "/vehicles", label: "Vehicles", icon: CarIcon }]
      : can(perms, "timesheets:approve")
        ? [{ href: "/timesheet", label: "Time Clock", icon: ClockIcon }]
        : [{ href: "/earnings", label: "Earnings", icon: ReceiptIcon }]),
    ...(can(perms, "customers:view")
      ? [{ href: "/customers", label: "Customers", icon: UsersIcon }]
      : [{ href: "/weekly-summary", label: "Weekly", icon: CalendarIcon }]),
    { href: "/timesheet", label: "Time Clock", icon: ClockIcon },
  ];
  const primaryHrefs = mobilePrimary.map((item) => item.href);
  const moreGroups = groups
    .map((group) => ({ ...group, items: group.items.filter((item) => !primaryHrefs.includes(item.href)) }))
    .filter((group) => group.items.length > 0);
  const moreActive = moreGroups.some((group) => group.items.some((item) => isActive(item.href, item.exact)));

  function isActive(href: string, exact = false) {
    if (exact) return pathname === href;
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  function groupHasActive(group: NavGroup) {
    return group.items.some((item) => isActive(item.href, item.exact));
  }

  function isGroupOpen(group: NavGroup) {
    if (groupHasActive(group) && groupOpen[group.key] === undefined) return true;
    return groupOpen[group.key] !== false;
  }

  function toggleGroup(key: string) {
    setGroupOpen((current) => ({ ...current, [key]: !(current[key] !== false) }));
  }

  function NavLink({ item }: { item: NavItem }) {
    const Icon = item.icon;
    const active = isActive(item.href, item.exact);
    return (
      <Link
        href={item.href}
        className={`nav-link ${active ? "nav-link-active" : ""} ${collapsed ? "justify-center px-2" : ""}`}
        aria-current={active ? "page" : undefined}
        aria-label={item.label}
        title={collapsed ? item.label : undefined}
      >
        <Icon className="h-[18px] w-[18px] shrink-0" />
        {!collapsed ? <span className="truncate">{item.label}</span> : null}
      </Link>
    );
  }

  function MoreLink({ item }: { item: NavItem }) {
    const Icon = item.icon;
    const active = isActive(item.href, item.exact);
    return (
      <Link
        href={item.href}
        onClick={() => setMoreOpen(false)}
        className={`flex min-h-[48px] items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors ${
          active
            ? "border-brand-300 bg-brand-50 text-brand-800"
            : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
        }`}
        aria-current={active ? "page" : undefined}
      >
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
            active ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-slate-600"
          }`}
        >
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">{item.label}</span>
        <span aria-hidden="true" className="text-slate-400">›</span>
      </Link>
    );
  }

  const sidebar = (
    <div className="flex h-full flex-col bg-navy-800 pb-[env(safe-area-inset-bottom)]">
      <div className={`flex items-center border-b border-white/10 py-5 ${collapsed ? "justify-center px-2" : "justify-between px-4"}`}>
        <Link href="/dashboard" className="block min-w-0" aria-label="VIP Motors dashboard">
          {collapsed ? (
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500 text-sm font-black text-navy-900">V</span>
          ) : (
            <Logo />
          )}
        </Link>
        {!collapsed ? (
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            className="rounded-md p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
          >
            <span aria-hidden="true" className="text-sm">‹</span>
          </button>
        ) : null}
      </div>
      {collapsed ? (
        <div className="px-2 pt-2">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="flex min-h-[36px] w-full items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Expand sidebar"
            title="Expand sidebar"
          >
            <span aria-hidden="true" className="text-sm">›</span>
          </button>
        </div>
      ) : null}
      <GlobalLocationSelector variant="nav" />
      <div className="px-3 pt-2">
        <RefreshButton variant="nav" />
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3" aria-label="Main navigation">
        {groups.map((group) => {
          const active = groupHasActive(group);
          const open = isGroupOpen(group);
          return (
            <div key={group.key} className="mb-3" data-nav-group={group.key}>
              {!collapsed ? (
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  aria-expanded={open}
                  className={`flex w-full items-center justify-between rounded px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-widest transition-colors ${
                    active ? "text-brand-300" : "text-slate-400/70 hover:text-slate-200"
                  }`}
                >
                  <span>{group.label}</span>
                  <span aria-hidden="true" className={`text-[10px] transition-transform ${open ? "" : "-rotate-90"}`}>▾</span>
                </button>
              ) : (
                <p className="sr-only">{group.label}</p>
              )}
              {open ? (
                <div className={`space-y-0.5 ${collapsed ? "border-t border-white/10 pt-1" : ""}`}>
                  {group.items.map((item) => (
                    <NavLink key={item.href} item={item} />
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}

        <button type="button" onClick={signOut} disabled={signingOut} className={`nav-link mt-2 w-full disabled:opacity-60 ${collapsed ? "justify-center px-2" : ""}`} aria-label="Logout" title={collapsed ? "Logout" : undefined}>
          <LogoutIcon className="h-[18px] w-[18px] shrink-0" />
          {!collapsed ? <span>{signingOut ? "Logging out…" : "Logout"}</span> : null}
        </button>
      </nav>

      {!collapsed ? <div className="px-5 py-4 text-[11px] text-slate-400/80">VIP Motors · Internal use only</div> : null}
    </div>
  );

  return (
    <GlobalLocationProvider initialValue={initialLocationValue} locations={locationOptions}>
      <div className="min-h-screen w-full bg-slate-50">
        <aside
          className={`fixed inset-y-0 left-0 z-30 hidden transition-[width] duration-200 lg:block ${collapsed ? "w-[72px]" : "w-[248px]"}`}
          data-sidebar-collapsed={collapsed ? "true" : "false"}
        >
          {sidebar}
        </aside>

        {moreOpen ? (
          <div className="fixed inset-0 z-50 lg:hidden">
            <button type="button" aria-label="Close more navigation" className="absolute inset-0 bg-slate-900/50" onClick={() => setMoreOpen(false)} />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="More navigation"
              className="more-sheet absolute inset-x-0 bottom-0 max-h-[88vh] overflow-y-auto overscroll-contain rounded-t-2xl border-t border-slate-200 bg-white pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 shadow-2xl"
            >
              <div className="mx-auto mb-2 h-1.5 w-12 rounded-full bg-slate-300" aria-hidden="true" />
              <div className="flex items-center justify-between gap-3 pb-2">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">More</h2>
                  <p className="text-xs text-slate-500">{user.name}</p>
                </div>
                <button ref={moreCloseRef} type="button" className="icon-button" aria-label="Close more navigation" onClick={() => setMoreOpen(false)}>
                  <XIcon className="h-5 w-5" />
                </button>
              </div>

              <nav aria-label="More sections" className="mt-2 space-y-3">
                {moreGroups.map((group) => (
                  <details key={group.key} open className="group rounded-xl border border-slate-200 bg-slate-50/60 px-2 py-1.5">
                    <summary className="flex min-h-[40px] cursor-pointer list-none items-center justify-between rounded-lg px-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                      <span>{group.label}</span>
                      <span aria-hidden="true" className="text-slate-400 transition-transform group-open:rotate-180">⌄</span>
                    </summary>
                    <div className="mt-1.5 space-y-2">
                      {group.items.map((item) => (
                        <MoreLink key={item.href} item={item} />
                      ))}
                    </div>
                  </details>
                ))}
              </nav>

              <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                <InstallApp />
                <button type="button" onClick={signOut} disabled={signingOut} className="btn-secondary w-full">
                  <LogoutIcon className="h-4 w-4" />
                  {signingOut ? "Logging out…" : "Sign out"}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <div className={`min-w-0 transition-[padding] duration-200 ${collapsed ? "lg:pl-[72px]" : "lg:pl-[248px]"}`}>
          <header className="app-header sticky top-0 z-20 border-b border-slate-200 bg-white pt-[env(safe-area-inset-top)]">
            <div className="flex min-h-14 items-center justify-between gap-2 sm:min-h-16 lg:gap-3">
              <Link href="/dashboard" className="flex min-h-[44px] min-w-0 items-center gap-2 whitespace-nowrap lg:hidden">
                <span className="text-[15px] font-extrabold tracking-tight text-navy-900 min-[380px]:text-base">VIP Motors</span>
                <span className="hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-brand-600 min-[520px]:inline">Title Tracker</span>
              </Link>
              <div className="hidden min-w-0 items-center gap-3 lg:flex">
                <span className="text-sm font-medium text-slate-500">VIP Motors</span>
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
                <RefreshButton />
                <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setMenuOpen((open) => !open)}
                  className="flex min-h-[44px] items-center gap-2 rounded-full py-1 pl-1 pr-2 text-sm text-slate-700 transition-colors hover:bg-slate-100"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-navy-800 text-xs font-bold text-white">{initials(user.name)}</span>
                  <span className="hidden max-w-[160px] truncate font-medium sm:inline">{user.name}</span>
                </button>
                {menuOpen ? (
                  <>
                    <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen(false)} />
                    <div className="absolute right-0 z-20 mt-2 w-60 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                      <div className="border-b border-slate-100 px-4 py-3">
                        <p className="truncate text-sm font-semibold text-slate-900">{user.name}</p>
                        <p className="truncate text-xs text-slate-500">{user.email}</p>
                        <p className="mt-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">{roleLabel(user.role)}</p>
                      </div>
                      <InstallApp />
                      <Link href="/settings/account" className="flex min-h-[44px] w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50" onClick={() => setMenuOpen(false)}>
                        <UserIcon className="h-4 w-4" /> Account Settings
                      </Link>
                      <button type="button" onClick={signOut} disabled={signingOut} className="flex min-h-[44px] w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
                        <LogoutIcon className="h-4 w-4" /> {signingOut ? "Logging out…" : "Sign out"}
                      </button>
                    </div>
                  </>
                ) : null}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 pb-2 lg:hidden">
              <MapPinIcon className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <GlobalLocationSelector variant="header" />
              </div>
            </div>
          </header>

          <main className="app-main min-w-0 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-4 sm:pt-6 lg:pb-[calc(2rem+env(safe-area-inset-bottom))] lg:pt-8">
            {children}
          </main>
        </div>

        <nav aria-label="Mobile navigation"         className="mobile-bottom-nav no-print fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_18px_rgba(15,23,42,0.08)] backdrop-blur lg:hidden">
          <div className="mx-auto grid max-w-2xl grid-cols-5">
            {mobilePrimary.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href, item.exact);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] font-semibold leading-tight transition-colors ${
                    active ? "bg-brand-50 text-brand-800" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  <Icon className={`h-5 w-5 ${active ? "text-brand-700" : "text-slate-500"}`} />
                  <span className="max-w-full whitespace-nowrap max-[359px]:text-[10px]">{item.label}</span>
                </Link>
              );
            })}
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              className={`flex min-h-[60px] flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] font-semibold leading-tight transition-colors ${
                moreActive ? "bg-brand-50 text-brand-800" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              <MenuIcon className={`h-5 w-5 ${moreActive ? "text-brand-700" : "text-slate-500"}`} />
              <span>More</span>
            </button>
          </div>
        </nav>
      </div>
    </GlobalLocationProvider>
  );
}
