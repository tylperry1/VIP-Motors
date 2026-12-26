"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "./Badge";
import type { DashboardActivityEvent } from "@/lib/dashboard-activity";

type FeedEvent = DashboardActivityEvent & { when: string };

const FILTERS: Array<{ key: "all" | DashboardActivityEvent["category"]; label: string }> = [
  { key: "all", label: "All Activity" },
  { key: "title", label: "Title Activity" },
  { key: "movement", label: "Movement" },
  { key: "bmv", label: "BMV" },
  { key: "assignments", label: "Assignments" },
  { key: "earnings", label: "Earnings" },
  { key: "payments", label: "Payments" },
];

function categoryLabel(category: DashboardActivityEvent["category"]): string {
  return FILTERS.find((filter) => filter.key === category)?.label ?? "Activity";
}

function toneFor(category: DashboardActivityEvent["category"]): "slate" | "blue" | "green" | "purple" | "yellow" {
  if (category === "bmv") return "blue";
  if (category === "movement") return "purple";
  if (category === "assignments") return "yellow";
  if (category === "earnings") return "green";
  if (category === "payments") return "yellow";
  return "slate";
}

export function RecentActivityFeed({ events, defaultLimit = 5 }: { events: FeedEvent[]; defaultLimit?: number }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const [showAll, setShowAll] = useState(false);
  const filtered = filter === "all" ? events : events.filter((event) => event.category === filter);
  const visible = showAll ? filtered : filtered.slice(0, defaultLimit);

  return (
    <div data-activity-feed="1" data-activity-default-limit={defaultLimit}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5 sm:px-4">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Activity filters">
          {FILTERS.map((item) => {
            const active = filter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key)}
                aria-pressed={active}
                className={`inline-flex min-h-[44px] items-center justify-center rounded-full border px-3 py-1 text-xs font-semibold transition-colors lg:min-h-0 ${
                  active
                    ? "border-brand-500 bg-brand-50 text-brand-800"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <span className="text-[11px] text-slate-500">
          Latest {Math.min(visible.length, filtered.length)} of {filtered.length}
        </span>
      </div>
      {visible.length === 0 ? (
        <p className="px-4 py-5 text-sm text-slate-500">No recent activity for this filter.</p>
      ) : (
        <ul className={`divide-y divide-slate-100 ${showAll ? "max-h-[28rem] overflow-y-auto" : ""}`}>
          {visible.map((event) => (
            <li key={event.id}>
              <Link href={event.href} className="flex items-start justify-between gap-3 px-3 py-2.5 hover:bg-slate-50 sm:px-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-sm font-semibold text-slate-900">{event.eventLabel}</p>
                    <Badge tone={toneFor(event.category)}>{categoryLabel(event.category)}</Badge>
                    {event.status ? <Badge tone="slate">{event.status}</Badge> : null}
                  </div>
                  <p className="mt-0.5 break-words text-xs text-slate-700">{event.subject}</p>
                  <p className="mt-0.5 break-words text-xs text-slate-500">
                    {event.detail}
                    {event.actor ? ` · ${event.actor}` : ""}
                  </p>
                </div>
                <p className="shrink-0 text-right text-[11px] text-slate-500">{event.when}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {filtered.length > defaultLimit ? (
        <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-2.5 sm:px-4">
          <span className="text-xs text-slate-500">
            {showAll ? "Showing all matching activity." : `Showing the latest ${defaultLimit} meaningful events.`}
          </span>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setShowAll((current) => !current)} data-activity-show-all>
            {showAll ? "Show Latest 5" : `View All Activity (${filtered.length})`}
          </button>
        </div>
      ) : null}
    </div>
  );
}
