"use client";

import { useState } from "react";

export function VehicleTabs({
  documents,
  details,
  documentsCount,
}: {
  documents: React.ReactNode;
  details: React.ReactNode;
  documentsCount: number;
}) {
  const [tab, setTab] = useState<"documents" | "details">("documents");

  const tabs = [
    { id: "documents" as const, label: `Documents (${documentsCount})` },
    { id: "details" as const, label: "Details / Notes" },
  ];

  return (
    <div className="mt-6">
      <div className="flex gap-6 border-b border-slate-200">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            aria-selected={tab === item.id}
            role="tab"
            className={`-mb-px border-b-2 pb-3 text-sm font-semibold transition-colors ${
              tab === item.id
                ? "border-brand-600 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="pt-5">{tab === "documents" ? documents : details}</div>
    </div>
  );
}
