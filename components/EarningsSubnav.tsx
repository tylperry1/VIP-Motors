"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function EarningsSubnav({ canAdmin, canReview = false }: { canAdmin: boolean; canReview?: boolean }) {
  const pathname = usePathname();
  const links = [
    { href: "/earnings", label: "Earnings Overview", exact: true },
    ...(canReview ? [{ href: "/earnings/submissions", label: "Submission Review", exact: false }] : []),
    ...(canAdmin
      ? [
          { href: "/earnings/settings", label: "Pay Rate Settings", exact: false },
          { href: "/earnings/history", label: "Compensation History", exact: false },
        ]
      : []),
  ];
  return (
    <nav aria-label="Earnings and pay sections" className="no-print -mx-1 flex flex-wrap gap-1.5 pb-1">
      {links.map((link) => {
        const active = link.exact
          ? pathname === link.href
          : pathname === link.href || pathname.startsWith(`${link.href}/`);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-[44px] items-center rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${
              active
                ? "border-brand-300 bg-brand-50 text-brand-800"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            }`}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
