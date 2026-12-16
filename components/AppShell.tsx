"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { InstallApp } from "./InstallApp";
import { Logo } from "./Logo";
import {
  CalendarIcon,
  CarIcon,
  DashboardIcon,
  LogoutIcon,
  MenuIcon,
  ReceiptIcon,
  SendIcon,
  SettingsIcon,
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
};

type NavItem = {
  href: string;
  label: string;
  icon: ({ className }: { className?: string }) => React.ReactNode;
  exact?: boolean;
};

function isAdmin(role: string): boolean {
  return role === "admin" || role === "master_admin";
}

export function AppShell({ user, children }: { user: ShellUser; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
    setMenuOpen(false);
  }, [pathname]);

  async function signOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  const mainItems: NavItem[] = [
    { href: "/dashboard", label: "Dashboard", icon: DashboardIcon, exact: true },
    { href: "/vehicles", label: "Vehicles & Titles", icon: CarIcon },
    { href: "/transfers", label: "Customer Title Transfers", icon: SendIcon },
    { href: "/dealers", label: "Dealers", icon: UsersIcon },
    { href: "/timesheet", label: "Timesheet", icon: CalendarIcon },
    { href: "/expenses", label: "Expenses", icon: ReceiptIcon },
  ];

  const settingsItems: NavItem[] = [
    { href: "/settings/account", label: "Account Settings", icon: UserIcon },
    ...(isAdmin(user.role) ? [{ href: "/settings/admin", label: "Administration", icon: SettingsIcon }] : []),
  ];

  function isActive(href: string, exact = false) {
    if (exact) return pathname === href;
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  function NavLink({ item }: { item: NavItem }) {
    const Icon = item.icon;
    const active = isActive(item.href, item.exact);
    return (
      <Link
        href={item.href}
        onClick={() => setMobileOpen(false)}
        className={`nav-link ${active ? "nav-link-active" : ""}`}
        aria-current={active ? "page" : undefined}
      >
        <Icon className="h-[18px] w-[18px]" />
        {item.label}
      </Link>
    );
  }

  const sidebar = (
    <div className="flex h-full flex-col bg-navy-800 pb-[env(safe-area-inset-bottom)]">
      <div className="border-b border-white/10 px-4 py-5">
        <Link href="/dashboard" className="block">
          <Logo />
        </Link>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4">
        <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-400/70">Main</p>
        <div className="space-y-0.5">
          {mainItems.map((item) => (
            <NavLink key={item.href} item={item} />
          ))}
        </div>

        <p className="mt-6 px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-400/70">
          Settings
        </p>
        <div className="space-y-0.5">
          {settingsItems.map((item) => (
            <NavLink key={item.href} item={item} />
          ))}
        </div>

        <button type="button" onClick={signOut} disabled={signingOut} className="nav-link mt-4 w-full disabled:opacity-60">
          <LogoutIcon className="h-[18px] w-[18px]" />
          {signingOut ? "Logging out…" : "Logout"}
        </button>
      </nav>

      <div className="px-5 py-4 text-[11px] text-slate-400/80">VIP Motors · Internal use only</div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] lg:block">{sidebar}</aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            className="absolute inset-0 bg-slate-900/50"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative h-full w-72 max-w-[85%] overflow-y-auto overscroll-contain shadow-2xl">
            <button
              type="button"
              aria-label="Close navigation"
              className="absolute right-3 top-[calc(1rem+env(safe-area-inset-top))] z-10 rounded-md p-2 text-white/70 hover:bg-white/10 hover:text-white"
              onClick={() => setMobileOpen(false)}
            >
              <XIcon className="h-5 w-5" />
            </button>
            {sidebar}
          </div>
        </div>
      ) : null}

      <div className="lg:pl-[248px]">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white px-4 pt-[env(safe-area-inset-top)] sm:px-6 lg:px-8">
          <div className="flex min-h-16 items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="icon-button lg:hidden"
                aria-label="Open navigation"
                onClick={() => setMobileOpen(true)}
              >
                <MenuIcon className="h-5 w-5" />
              </button>
              <span className="hidden text-sm font-medium text-slate-500 md:inline">VIP Motors</span>
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 text-sm text-slate-700 transition-colors hover:bg-slate-100"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-navy-800 text-xs font-bold text-white">
                  {initials(user.name)}
                </span>
                <span className="hidden font-medium sm:inline">{user.name}</span>
              </button>

              {menuOpen ? (
                <>
                  <button
                    type="button"
                    aria-label="Close menu"
                    className="fixed inset-0 z-10 cursor-default"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div className="absolute right-0 z-20 mt-2 w-56 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                    <div className="border-b border-slate-100 px-4 py-3">
                      <p className="truncate text-sm font-semibold text-slate-900">{user.name}</p>
                      <p className="truncate text-xs text-slate-500">{user.email}</p>
                      <p className="mt-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                        {roleLabel(user.role)}
                      </p>
                    </div>
                    <InstallApp />
                    <Link
                      href="/settings/account"
                      className="flex w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      onClick={() => setMenuOpen(false)}
                    >
                      <UserIcon className="h-4 w-4" />
                      Account Settings
                    </Link>
                    <button
                      type="button"
                      onClick={signOut}
                      disabled={signingOut}
                      className="flex w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <LogoutIcon className="h-4 w-4" />
                      {signingOut ? "Logging out…" : "Sign out"}
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </header>

        <main className="px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 lg:px-8 lg:pb-[calc(2rem+env(safe-area-inset-bottom))] lg:pt-8">
          {children}
        </main>
      </div>
    </div>
  );
}
