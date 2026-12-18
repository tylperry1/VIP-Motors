"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function EarningsSubnav({ canAdmin }: { canAdmin: boolean }) {
  const pathname = usePathname();
  const links = [
    { href: "/earnings", label: "Earnings Overview", exact: true },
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
            className="btn-secondary btn-sm"
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
