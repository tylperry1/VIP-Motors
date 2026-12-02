"use client";

import { useState } from "react";

type TabId = "documents" | "titles-out" | "registration" | "resources" | "details";

export function VehicleTabs({
  documents,
  titlesOut,
  registration,
  resources,
  details,
  documentsCount,
}: {
  documents: React.ReactNode;
  titlesOut: React.ReactNode;
  registration: React.ReactNode;
  resources: React.ReactNode;
  details: React.ReactNode;
  documentsCount: number;
}) {
  const [tab, setTab] = useState<TabId>("documents");

  const tabs: { id: TabId; label: string }[] = [
    { id: "documents", label: `Documents (${documentsCount})` },
    { id: "titles-out", label: "Titles Out" },
    { id: "registration", label: "Registration History" },
    { id: "resources", label: "Related Resources" },
    { id: "details", label: "Details / Notes" },
  ];

  const panels: Record<TabId, React.ReactNode> = {
    documents,
    "titles-out": titlesOut,
    registration,
    resources,
    details,
  };

  return (
    <div className="mt-6">
      <div className="-mx-1 flex gap-5 overflow-x-auto border-b border-slate-200 px-1 sm:gap-6">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            aria-selected={tab === item.id}
            role="tab"
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 pb-3 text-sm font-semibold transition-colors ${
              tab === item.id
                ? "border-brand-600 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="pt-5">{panels[tab]}</div>
    </div>
  );
}
