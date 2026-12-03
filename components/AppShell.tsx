"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { GlobalSearch } from "./GlobalSearch";
import { InstallApp } from "./InstallApp";
import { Logo } from "./Logo";
import {
  AlertIcon,
  CarIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  DashboardIcon,
  DownloadIcon,
  FileIcon,
  LogoutIcon,
  MapPinIcon,
  MenuIcon,
  ReceiptIcon,
  SendIcon,
  TotalLossIcon,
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
  icon: typeof DashboardIcon;
  exact?: boolean;
};

type NavSection = {
  label: string;
  items: NavItem[];
};

const TITLE_OPERATIONS: NavItem[] = [
  { href: "/vehicles?view=title", label: "Title Tracker", icon: CarIcon },
  { href: "/titles-out", label: "Titles Out", icon: SendIcon },
  { href: "/total-loss", label: "Total Loss Tracker", icon: TotalLossIcon },
];

export function AppShell({ user, children }: { user: ShellUser; children: React.ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const titleTracker = pathname === "/vehicles" && searchParams.get("view") === "title";
  const searchKey = searchParams.toString();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
    setMenuOpen(false);
  }, [pathname, searchKey]);

  async function signOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  const sections: NavSection[] = [
    {
      label: "Main",
      items: [
        { href: "/dashboard", label: "Dashboard", icon: DashboardIcon, exact: true },
        { href: "/customers", label: "Customers", icon: UsersIcon },
        { href: "/vehicles", label: "Vehicles", icon: CarIcon },
      ],
    },
    {
      label: "Title Work",
      items: TITLE_OPERATIONS,
    },
    {
      label: "Documents & Finances",
      items: [
        { href: "/documents", label: "Documents & Receipts", icon: FileIcon },
        { href: "/expenses", label: "Expenses & Reimbursements", icon: ReceiptIcon },
        { href: "/reports", label: "Reports & Exports", icon: DownloadIcon },
      ],
    },
    {
      label: "Dealer Tools",
      items: [
        { href: "/resources", label: "BMV Forms", icon: FileIcon },
        { href: "/bmv-locations", label: "BMV Locations", icon: MapPinIcon },
      ],
    },
    {
      label: "Administration",
      items: [
        { href: "/settings", label: "Settings", icon: CheckCircleIcon },
        { href: "/account/security", label: "Security & 2FA", icon: AlertIcon },
        ...(user.role === "master_admin"
          ? [{ href: "/system-health", label: "System Health", icon: DashboardIcon }]
          : []),
      ],
    },
  ];

  function isActive(href: string, exact = false) {
    if (href === "/") return pathname === "/";
    if (href === "/vehicles?view=title") return titleTracker;
    if (href === "/vehicles") {
      return pathname.startsWith("/vehicles/") || (pathname === "/vehicles" && !titleTracker);
    }
    return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  }

  function NavLink({ item, nested = false }: { item: NavItem; nested?: boolean }) {
    const Icon = item.icon;
    const active = isActive(item.href, item.exact);
    return (
      <Link
        href={item.href}
        onClick={() => setMobileOpen(false)}
        className={`nav-link ${active ? "nav-link-active" : ""} ${nested ? "pl-9 text-[13px]" : ""}`}
        aria-current={active ? "page" : undefined}
      >
        <Icon className={nested ? "h-4 w-4" : "h-[18px] w-[18px]"} />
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
        {sections.map((section, index) => (
          <div key={section.label} className={index === 0 ? "" : "mt-5"}>
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-400/70">
              {section.label}
            </p>
            <div className="space-y-0.5">
              {section.items.map((item) => (
                <NavLink key={item.href} item={item} />
              ))}
            </div>
          </div>
        ))}

        <button type="button" onClick={signOut} disabled={signingOut} className="nav-link mt-3 w-full disabled:opacity-60">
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

            <div className="hidden min-w-0 flex-1 justify-center md:flex">
              <GlobalSearch />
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
                    <Link
                      href="/settings"
                      className="flex w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      onClick={() => setMenuOpen(false)}
                    >
                      <UserIcon className="h-4 w-4" />
                      Settings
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

          <div className="pb-3 md:hidden">
            <GlobalSearch />
          </div>
        </header>

        <main className="px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 lg:px-8 lg:pb-[calc(2rem+env(safe-area-inset-bottom))] lg:pt-8">
          {children}
        </main>
      </div>
    </div>
  );
}
