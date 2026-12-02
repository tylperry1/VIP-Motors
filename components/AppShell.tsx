"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { InstallApp } from "./InstallApp";
import { Logo } from "./Logo";
import {
  AlertIcon,
  CarIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  DashboardIcon,
  FileIcon,
  LogoutIcon,
  ReceiptIcon,
  SendIcon,
  UploadIcon,
  UserIcon,
  MenuIcon,
  PlusCircleIcon,
  UsersIcon,
  XIcon,
} from "./Icons";
import { initials } from "@/lib/format";
import { isAdminRole, isMasterAdminRole, roleLabel, type UserRole } from "@/lib/roles";

type ShellUser = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
};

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

  const navigation = [
    { href: "/dashboard", label: "Dashboard", icon: DashboardIcon, exact: true },
    { href: "/vehicles", label: "Title Tracker", icon: CarIcon, exact: false },
    { href: "/vehicles/new", label: "New Title", icon: PlusCircleIcon, exact: true },
    { href: "/titles-out", label: "Titles Out", icon: SendIcon, exact: false },
    { href: "/expenses", label: "Expenses", icon: ReceiptIcon, exact: false },
    ...(user.role === "manager" || isAdminRole(user.role)
      ? [{ href: "/import", label: "Excel Import", icon: UploadIcon, exact: false }]
      : []),
    { href: "/resources", label: "Resource Center", icon: FileIcon, exact: false },
    { href: "/checklists", label: "Checklists", icon: CheckCircleIcon, exact: false },
    ...(isAdminRole(user.role)
      ? [
          { href: "/users", label: "Users", icon: UsersIcon, exact: false },
          { href: "/admin/registration", label: "Registration Access", icon: AlertIcon, exact: false },
        ]
      : []),
    ...(isMasterAdminRole(user.role)
      ? [
          { href: "/admin", label: "Master Admin", icon: FileIcon, exact: true },
          { href: "/admin/security", label: "Security", icon: AlertIcon, exact: false },
        ]
      : []),
    { href: "/account/security", label: "Account Security", icon: UserIcon, exact: false },
  ];

  function isActive(href: string) {
    if (href === "/vehicles") {
      return (
        pathname === "/vehicles" ||
        (/^\/vehicles\/[^/]+(\/edit)?$/.test(pathname) && pathname !== "/vehicles/new")
      );
    }
    if (href === "/resources") return pathname.startsWith("/resources");
    if (href === "/admin") return pathname === "/admin";
    if (href === "/vehicles/new") return pathname === "/vehicles/new";
    if (href === "/dashboard") return pathname === "/dashboard";
    if (href === "/titles-out") return pathname.startsWith("/titles-out");
    if (href === "/expenses") return pathname.startsWith("/expenses");
    if (href === "/import") return pathname.startsWith("/import");
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  const sidebar = (
    <div className="flex h-full flex-col bg-navy-800 pb-[env(safe-area-inset-bottom)]">
      <div className="border-b border-white/10 px-4 py-5">
        <Link href="/dashboard" className="block">
          <Logo />
        </Link>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4">
        {navigation.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`nav-link ${active ? "nav-link-active" : ""}`}
              aria-current={active ? "page" : undefined}
            >
              <Icon className="h-[18px] w-[18px]" />
              {item.label}
            </Link>
          );
        })}

        <button type="button" onClick={signOut} disabled={signingOut} className="nav-link w-full disabled:opacity-60">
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
        <header className="sticky top-0 z-20 flex min-h-16 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 pt-[env(safe-area-inset-top)] sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="icon-button lg:hidden"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
            >
              <MenuIcon className="h-5 w-5" />
            </button>
            <span className="text-sm font-medium text-slate-500">Title Tracker</span>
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
              <ChevronDownIcon className="h-4 w-4 text-slate-400" />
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
        </header>

        <main className="px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 lg:px-8 lg:pb-[calc(2rem+env(safe-area-inset-bottom))] lg:pt-8">
          {children}
        </main>
      </div>
    </div>
  );
}
