"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";

type SectionState = Record<string, boolean>;

type DashboardLayoutContextValue = {
  collapsed: SectionState;
  toggle: (id: string) => void;
  restore: () => void;
  hydrated: boolean;
};

const DashboardLayoutContext = createContext<DashboardLayoutContextValue | null>(null);

export function DashboardLayoutProvider({
  userId,
  children,
}: {
  userId: string;
  children: React.ReactNode;
}) {
  const storageKey = `vip-dashboard-sections:${userId}`;
  const [collapsed, setCollapsed] = useState<SectionState>({});
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as SectionState;
        if (parsed && typeof parsed === "object") {
          const next: SectionState = {};
          for (const [key, value] of Object.entries(parsed)) {
            if (value === true) next[key] = true;
          }
          setCollapsed(next);
        }
      }
    } catch {
      // Ignore storage failures in private browsing.
    }
    setHydrated(true);
  }, [storageKey]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(collapsed));
    } catch {
      // Ignore storage failures.
    }
  }, [collapsed, hydrated, storageKey]);

  const value = useMemo<DashboardLayoutContextValue>(
    () => ({
      collapsed,
      toggle: (id) => setCollapsed((current) => ({ ...current, [id]: !current[id] })),
      restore: () => setCollapsed({}),
      hydrated,
    }),
    [collapsed, hydrated],
  );

  return <DashboardLayoutContext.Provider value={value}>{children}</DashboardLayoutContext.Provider>;
}

export function RestoreDashboardLayoutButton() {
  const context = useContext(DashboardLayoutContext);
  if (!context) return null;
  const collapsedCount = Object.values(context.collapsed).filter(Boolean).length;
  return (
    <button
      type="button"
      className="btn-secondary btn-sm"
      onClick={context.restore}
      disabled={collapsedCount === 0}
      data-dashboard-restore
    >
      Restore Default Layout
    </button>
  );
}

export function DashboardSection({
  id,
  title,
  subtitle,
  summary,
  action,
  children,
  className = "",
}: {
  id: string;
  title: string;
  subtitle?: string;
  summary: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const context = useContext(DashboardLayoutContext);
  const isCollapsed = Boolean(context?.collapsed[id]);
  const panelId = `dashboard-section-${id}`;
  const headingId = `${panelId}-heading`;

  return (
    <section
      className={`card min-w-0 overflow-hidden scroll-mt-24 ${className}`}
      aria-labelledby={headingId}
      data-dashboard-section={id}
      data-collapsed={isCollapsed ? "true" : "false"}
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 px-3 py-3 sm:px-4">
        <div className="w-full min-w-0 sm:w-auto sm:flex-1">
          <h2 id={headingId} className="text-base font-bold tracking-tight text-slate-900">
            {title}
          </h2>
          {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {action}
          <button
            type="button"
            className="btn-tertiary btn-sm"
            aria-expanded={!isCollapsed}
            aria-controls={panelId}
            onClick={() => context?.toggle(id)}
            data-dashboard-toggle={id}
          >
            {isCollapsed ? "Show" : "Hide"}
            <span aria-hidden="true" className={`transition-transform ${isCollapsed ? "-rotate-90" : ""}`}>
              ▾
            </span>
          </button>
        </div>
      </div>
      <p
        className={`px-3 py-2.5 text-xs font-medium text-slate-600 sm:px-4 ${isCollapsed ? "" : "hidden"}`}
        data-dashboard-summary={id}
      >
        {summary}
      </p>
      <div id={panelId} hidden={isCollapsed}>
        {children}
      </div>
    </section>
  );
}
