"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { GlobalLocationProvider, GlobalLocationSelector } from "./GlobalLocation";
import { InstallApp } from "./InstallApp";
import { RefreshButton } from "./RefreshButton";
import { HeaderSearch } from "./HeaderSearch";
import { QrScannerButton } from "./VehicleQrScanner";
import { Logo } from "./Logo";
import { ThemeProvider, type ThemeMode } from "./ThemeProvider";
import { ThemeSelector } from "./ThemeSelector";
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
  ScanIcon,
  SendIcon,
  SettingsIcon,
  TrashIcon,
  UserIcon,
  UsersIcon,
  XIcon,
} from "./Icons";
import { initials } from "@/lib/format";
import { roleLabel, type UserRole } from "@/lib/roles";
import {
  buildMobilePrimary,
  buildNavigation,
  isNavHrefActive,
  type NavGroup,
  type NavIconKey,
  type NavItem,
} from "@/lib/navigation";

type ShellUser = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  permissions: string[];
};

const NAV_ICONS: Record<NavIconKey, ({ className }: { className?: string }) => React.ReactNode> = {
  dashboard: DashboardIcon,
  car: CarIcon,
  users: UsersIcon,
  file: FileIcon,
  pin: MapPinIcon,
  clock: ClockIcon,
  calendar: CalendarIcon,
  receipt: ReceiptIcon,
  send: SendIcon,
  settings: SettingsIcon,
  trash: TrashIcon,
  scan: ScanIcon,
};

const SIDEBAR_KEY = "vip-sidebar-collapsed";
const GROUPS_KEY = "vip-sidebar-group-state";

export function AppShell({
  user,
  initialLocationValue,
  locationOptions,
  themePreference = "auto",
  children,
}: {
  user: ShellUser;
  initialLocationValue: string;
  locationOptions: { id: string; name: string }[];
  themePreference?: ThemeMode;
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
  const canScan = perms.includes("*") || perms.includes("vehicles:view");
  const groups: NavGroup[] = buildNavigation(perms);
  const mobilePrimary = buildMobilePrimary(perms);
  const primaryHrefs = new Set(mobilePrimary.map((item) => item.href));
  function itemIsPrimary(item: NavItem): boolean {
    return primaryHrefs.has(item.href);
  }
  const moreGroups = groups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          !itemIsPrimary(item) ||
          (item.children ?? []).some((child) => !itemIsPrimary(child)),
      ),
    }))
    .filter((group) => group.items.length > 0);
  const moreActive = moreGroups.some((group) =>
    group.items.some((item) => itemIsActive(item)),
  );

  function isActive(href: string, exact = false) {
    return isNavHrefActive(pathname, href, exact);
  }

  function itemIsActive(item: NavItem): boolean {
    return isActive(item.href, item.exact) || (item.children ?? []).some((child) => isActive(child.href, child.exact));
  }

  function groupHasActive(group: NavGroup) {
    return group.items.some((item) => itemIsActive(item));
  }

  function isGroupOpen(group: NavGroup) {
    if (groupHasActive(group) && groupOpen[group.key] === undefined) return true;
    return groupOpen[group.key] !== false;
  }

  function toggleGroup(key: string) {
    setGroupOpen((current) => ({ ...current, [key]: !(current[key] !== false) }));
  }

  function NavLink({ item, child = false }: { item: NavItem; child?: boolean }) {
    const Icon = NAV_ICONS[item.icon];
    const active = isActive(item.href, item.exact);
    return (
      <Link
        href={item.href}
        className={`nav-link group relative ${active ? "nav-link-active" : ""} ${
          collapsed ? "justify-center px-2" : child ? "pl-7 text-[13px]" : ""
        }`}
        aria-current={active ? "page" : undefined}
        aria-label={item.label}
        data-nav-href={item.href}
      >
        {active && !collapsed ? (
          <span
            aria-hidden="true"
            className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r bg-brand-400"
          />
        ) : null}
        {child && !collapsed ? (
          <span aria-hidden="true" className={`h-1 w-1 shrink-0 rounded-full ${active ? "bg-brand-400" : "bg-slate-400"}`} />
        ) : (
          <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? "text-brand-300" : ""}`} />
        )}
        {!collapsed ? <span className="truncate">{item.label}</span> : null}
        {collapsed ? (
          <span
            role="tooltip"
            className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 hidden -translate-y-1/2 whitespace-nowrap rounded-md bg-navy-900 px-2 py-1 text-xs font-semibold text-white shadow-lg group-hover:block group-focus-visible:block"
          >
            {item.label}
          </span>
        ) : null}
      </Link>
    );
  }

  function MoreLink({ item, child = false }: { item: NavItem; child?: boolean }) {
    const Icon = NAV_ICONS[item.icon];
    const active = isActive(item.href, item.exact);
    return (
      <Link
        href={item.href}
        onClick={() => setMoreOpen(false)}
        className={`flex min-h-[48px] items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors ${
          child ? "ml-3" : ""
        } ${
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
                    <div key={item.href}>
                      <NavLink item={item} />
                      {!collapsed && item.children && itemIsActive(item) ? (
                        <div className="mt-0.5 space-y-0.5">
                          {item.children.map((child) => (
                            <NavLink key={child.href} item={child} child />
                          ))}
                        </div>
                      ) : null}
                    </div>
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

      {!collapsed ? (
        <div className="border-t border-white/10">
          <div className="px-4 pt-3">
            <p className="truncate text-[13px] font-semibold text-[#f0ebe1]">{user.name}</p>
            <p className="truncate text-[11px] text-slate-400">{roleLabel(user.role)}</p>
          </div>
          <div className="sidebar-theme">
            <ThemeSelector />
          </div>
          <div className="px-5 pb-4 pt-1 text-[11px] text-slate-400/80">VIP Motors · Internal use only</div>
        </div>
      ) : null}
    </div>
  );

  return (
    <ThemeProvider initialMode={themePreference}>
    <GlobalLocationProvider initialValue={initialLocationValue} locations={locationOptions}>
      <div className="min-h-screen w-full bg-slate-50">
        <aside
          className={`fixed inset-y-0 left-0 z-30 hidden transition-[width] duration-200 lg:block ${collapsed ? "w-[76px]" : "w-[272px]"}`}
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
                      {group.items.flatMap((item) => [
                        ...(!itemIsPrimary(item) ? [<MoreLink key={item.href} item={item} />] : []),
                        ...(item.children ?? [])
                          .filter((child) => !itemIsPrimary(child))
                          .map((child) => (
                            <MoreLink key={child.href} item={child} child />
                          )),
                      ])}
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

        <div className={`min-w-0 transition-[padding] duration-200 ${collapsed ? "lg:pl-[76px]" : "lg:pl-[272px]"}`}>
          <header className="app-header sticky top-0 z-20 border-b border-slate-200 bg-white pt-[env(safe-area-inset-top)]">
            <div className="flex min-h-14 items-center justify-between gap-2 sm:min-h-16 lg:gap-3">
              <Link href="/dashboard" className="flex min-h-[44px] min-w-0 items-center gap-2 whitespace-nowrap lg:hidden">
                <span className="text-[15px] font-extrabold tracking-tight text-navy-900 min-[380px]:text-base">VIP Motors</span>
                <span className="hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-brand-600 min-[520px]:inline">Title Tracker</span>
              </Link>
              <div className="hidden min-w-0 shrink-0 items-center gap-3 lg:flex">
                <span className="text-sm font-medium text-slate-500">VIP Motors</span>
              </div>
              <div className="hidden min-w-0 flex-1 justify-center px-2 lg:flex">
                <HeaderSearch className="w-full max-w-xl" canScan={canScan} />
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
                    <div className="absolute right-0 z-20 mt-2 w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
                      <div className="border-b border-slate-100 px-4 py-3">
                        <p className="truncate text-sm font-semibold text-slate-900">{user.name}</p>
                        <p className="truncate text-xs text-slate-500">{user.email}</p>
                        <p className="mt-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">{roleLabel(user.role)}</p>
                      </div>
                      <InstallApp />
                      <Link href="/settings/account" className="menu-item" onClick={() => setMenuOpen(false)}>
                        <UserIcon /> Account Settings
                      </Link>
                      <div className="border-t border-slate-100">
                        <ThemeSelector />
                      </div>
                      <div className="border-t border-slate-100">
                        <button type="button" onClick={signOut} disabled={signingOut} className="menu-item">
                          <LogoutIcon /> {signingOut ? "Logging out…" : "Sign out"}
                        </button>
                      </div>
                    </div>
                  </>
                ) : null}
                </div>
              </div>
            </div>

            <div className="pb-2 lg:hidden">
              <HeaderSearch className="w-full" canScan={canScan} />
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

        <nav aria-label="Mobile navigation" className="mobile-bottom-nav no-print fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_18px_rgba(15,23,42,0.08)] backdrop-blur lg:hidden">
          <div className={`mx-auto grid max-w-2xl ${canScan ? "grid-cols-6" : "grid-cols-5"}`}>
            {mobilePrimary.map((item) => {
              const Icon = NAV_ICONS[item.icon];
              const active = isActive(item.href, item.exact);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-label={item.label}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-1 px-0.5 py-2 text-center text-[11px] font-semibold leading-tight transition-colors ${
                    active ? "bg-brand-50 text-brand-800" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  <Icon className={`h-5 w-5 shrink-0 ${active ? "text-brand-700" : "text-slate-500"}`} />
                  <span className="max-w-full whitespace-nowrap text-[10px] leading-[1.1] tracking-tight max-[359px]:text-[9px]">{item.shortLabel ?? item.label}</span>
                </Link>
              );
            })}
            {canScan ? <QrScannerButton variant="mobile-nav" /> : null}
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              className={`flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] font-semibold leading-tight transition-colors ${
                moreActive ? "bg-brand-50 text-brand-800" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              <MenuIcon className={`h-5 w-5 shrink-0 ${moreActive ? "text-brand-700" : "text-slate-500"}`} />
              <span>More</span>
            </button>
          </div>
        </nav>
      </div>
    </GlobalLocationProvider>
    </ThemeProvider>
  );
}
