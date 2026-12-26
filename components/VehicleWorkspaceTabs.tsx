"use client";

import { useEffect, useState } from "react";
import {
  VEHICLE_WORKSPACE_TABS,
  normalizeVehicleWorkspaceTab,
  tabFromHash,
  type VehicleWorkspaceTabKey,
} from "@/lib/vehicle-workspace-tabs";

export { VEHICLE_WORKSPACE_TABS, normalizeVehicleWorkspaceTab, type VehicleWorkspaceTabKey };

export function VehicleWorkspaceTabs({
  initialTab,
  panels,
}: {
  initialTab: VehicleWorkspaceTabKey;
  panels: Record<VehicleWorkspaceTabKey, React.ReactNode>;
}) {
  const [active, setActive] = useState<VehicleWorkspaceTabKey>(initialTab);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("tab");
    const fromHash = tabFromHash(window.location.hash);
    const next = fromHash ?? (params.get("titleOps") === "1" ? "title-transactions" : requested ? normalizeVehicleWorkspaceTab(requested) : null);
    if (next) setActive(next);

    function onHashChange() {
      const tab = tabFromHash(window.location.hash);
      if (tab) setActive(tab);
    }
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  function selectTab(next: VehicleWorkspaceTabKey) {
    setActive(next);
    const url = new URL(window.location.href);
    url.searchParams.delete("titleOps");
    url.searchParams.set("tab", next);
    url.hash = "";
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }

  return (
    <div data-vehicle-tabs="1" data-active-tab={active}>
      <nav
        role="tablist"
        aria-label="Vehicle workspace sections"
        className="z-10 -mx-1 mt-3 flex gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50/95 px-1 py-2 backdrop-blur lg:sticky lg:top-[calc(4rem+1px+env(safe-area-inset-top))]"
      >
        {VEHICLE_WORKSPACE_TABS.map((tab) => {
          const selected = active === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              id={`vehicle-tab-button-${tab.key}`}
              aria-selected={selected}
              aria-controls={`vehicle-tab-${tab.key}`}
              onClick={() => selectTab(tab.key)}
              data-vehicle-tab={tab.key}
              className={`min-h-[44px] shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors lg:min-h-[40px] ${
                selected
                  ? "border-brand-300 bg-white text-brand-800 shadow-sm"
                  : "border-transparent text-slate-600 hover:bg-white hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {VEHICLE_WORKSPACE_TABS.map((tab) => (
        <div
          key={tab.key}
          id={`vehicle-tab-${tab.key}`}
          role="tabpanel"
          aria-labelledby={`vehicle-tab-button-${tab.key}`}
          hidden={active !== tab.key}
          className="mt-4 space-y-4"
        >
          {panels[tab.key]}
        </div>
      ))}
    </div>
  );
}
