import Link from "next/link";

/**
 * Secondary view navigation for the unified Vehicles & Titles module.
 * Title transfers, deadlines, movement, BMV submissions, activity records and
 * title compensation are all reached from here rather than separate sidebar items.
 */
export function TitleWorkspaceNav({
  active,
  canViewTransfers,
  canEditTitles,
  canEditBmv,
  canViewTitleCompensation,
}: {
  active?: string;
  canViewTransfers: boolean;
  canEditTitles: boolean;
  canEditBmv: boolean;
  canViewTitleCompensation: boolean;
}) {
  const links = [
    { key: "all_vehicles", href: "/vehicles", label: "All Vehicles" },
    { key: "all_title_transactions", href: "/vehicles?view=all_title_transactions", label: "Title Transactions" },
    { key: "title_records", href: "/vehicles?view=title_records", label: "Title Records" },
    ...(canViewTransfers
      ? [
          { key: "transfers", href: "/transfers", label: "Title Transfers" },
          { key: "deadlines", href: "/title-deadlines", label: "Title Deadlines" },
        ]
      : []),
    ...(canEditTitles ? [{ key: "movement", href: "/vehicles?unverifiedLocation=1", label: "Title Movement" }] : []),
    ...(canEditTitles || canEditBmv
      ? [{ key: "bmv_submissions", href: "/vehicles?processingStatus=ready_for_bmv", label: "BMV Submissions" }]
      : []),
    ...(canViewTitleCompensation
      ? [{ key: "title_compensation", href: "/earnings", label: "Title Compensation" }]
      : []),
  ];
  return (
    <nav aria-label="Vehicles and Titles sections" className="no-print mt-3 -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" data-title-workspace-nav="1">
      {links.map((link) => {
        const isActive = active === link.key;
        return (
          <Link
            key={link.key}
            href={link.href}
            aria-current={isActive ? "page" : undefined}
            className={`inline-flex min-h-[40px] shrink-0 items-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              isActive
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
