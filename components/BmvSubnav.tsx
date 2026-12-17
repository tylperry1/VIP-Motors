"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/bmv-documents", label: "Overview", exact: true },
  { href: "/bmv-documents/workflows", label: "Active Workflows" },
  { href: "/bmv-documents/templates", label: "Workflow Templates" },
  { href: "/bmv-documents/states", label: "States" },
  { href: "/bmv-documents/library", label: "Document Library" },
];

export function BmvSubnav() {
  const pathname = usePathname();
  return (
    <nav aria-label="BMV Document Center sections" className="no-print -mx-1 flex flex-wrap gap-1.5 pb-1">
      {LINKS.map((link) => {
        const active = link.exact ? pathname === link.href : pathname === link.href || pathname.startsWith(`${link.href}/`);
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
