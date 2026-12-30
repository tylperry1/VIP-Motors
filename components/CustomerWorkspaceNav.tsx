import Link from "next/link";

export const CUSTOMER_WORKSPACE_TABS = [
  { key: "overview", label: "Overview" },
  { key: "account", label: "Account" },
  { key: "deals", label: "Deal Numbers" },
  { key: "vehicles", label: "Vehicles" },
  { key: "transfers", label: "Title Transfers" },
  { key: "documents", label: "Documents" },
  { key: "expenses", label: "Expenses" },
  { key: "notes", label: "Notes" },
  { key: "activity", label: "Activity" },
] as const;

export type CustomerWorkspaceTab = (typeof CUSTOMER_WORKSPACE_TABS)[number]["key"];

export function CustomerWorkspaceNav({
  customerId,
  active,
  counts,
}: {
  customerId: string;
  active: CustomerWorkspaceTab;
  counts?: Partial<Record<CustomerWorkspaceTab, number>>;
}) {
  return (
    <nav
      aria-label="Customer sections"
      role="tablist"
      className="-mx-3 mt-4 overflow-x-auto border-b border-slate-200 bg-slate-50/95 px-3 [scrollbar-width:thin] sm:mx-0 sm:rounded-t-xl sm:px-0"
      data-customer-workspace-nav
    >
      <div className="flex min-w-max gap-1 pb-0">
        {CUSTOMER_WORKSPACE_TABS.map((tab) => {
          const selected = tab.key === active;
          return (
            <Link
              key={tab.key}
              href={`/customers/${customerId}?tab=${tab.key}`}
              role="tab"
              aria-selected={selected}
              aria-current={selected ? "page" : undefined}
              data-customer-tab={tab.key}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm font-semibold transition-colors ${
                selected
                  ? "border-brand-600 text-brand-800"
                  : "border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900"
              }`}
            >
              {tab.label}
              {typeof counts?.[tab.key] === "number" && (counts[tab.key] ?? 0) > 0 ? (
                <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                  {counts[tab.key]}
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
