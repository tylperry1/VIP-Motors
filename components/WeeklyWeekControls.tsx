"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatLongDate } from "@/lib/format";
import { BUSINESS_TIMEZONE, BUSINESS_TIMEZONE_LABEL } from "@/lib/timezone";
import { addDays } from "@/lib/weeks";

export function WeeklyWeekControls({
  weekStart,
  weekEnd,
  currentWeekStart,
  employeeName,
  canSupervise,
  users,
  targetUserId,
  locationTokens = [],
  bmvLocationId = "",
}: {
  weekStart: string;
  weekEnd: string;
  currentWeekStart: string;
  employeeName: string;
  canSupervise: boolean;
  users: { id: string; name: string }[];
  targetUserId: string;
  locationTokens?: string[];
  bmvLocationId?: string;
}) {
  const router = useRouter();

  function hrefFor(week: string, userId = targetUserId) {
    const query = new URLSearchParams();
    query.set("week", week);
    if (canSupervise && userId) query.set("userId", userId);
    for (const token of locationTokens) query.append("locations", token);
    if (bmvLocationId) query.set("bmvLocationId", bmvLocationId);
    return `/weekly-summary?${query.toString()}`;
  }

  function go(week: string, userId = targetUserId) {
    router.push(hrefFor(week, userId));
  }

  return (
    <section className="card mt-4 p-4 sm:p-5" aria-label="Weekly report period and employee">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Week beginning</p>
          <p className="mt-1 text-base font-bold text-slate-900">{formatLongDate(weekStart)}</p>
          <p className="font-mono text-xs text-slate-500">{weekStart}</p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Week ending</p>
          <p className="mt-1 text-base font-bold text-slate-900">{formatLongDate(weekEnd)}</p>
          <p className="font-mono text-xs text-slate-500">{weekEnd}</p>
        </div>
        <div>
          <label htmlFor="weekly-employee" className="mb-2 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            Employee
          </label>
          {canSupervise && users.length > 0 ? (
            <select
              id="weekly-employee"
              className="input"
              value={targetUserId}
              onChange={(event) => go(weekStart, event.target.value)}
            >
              {users.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                </option>
              ))}
            </select>
          ) : (
            <p className="mt-1 text-base font-bold text-slate-900">{employeeName}</p>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="w-full sm:w-auto">
          <label htmlFor="week-selector" className="label">
            Week selector
          </label>
          <input
            id="week-selector"
            type="date"
            className="input w-full sm:w-auto"
            value={weekStart}
            onChange={(event) => {
              if (event.target.value) go(event.target.value);
            }}
            aria-label="Week selector"
          />
        </div>
        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-3 sm:flex sm:flex-wrap">
          <Link href={hrefFor(addDays(weekStart, -7))} className="btn-secondary w-full sm:w-auto" aria-label="Previous week">
            ← Previous week
          </Link>
          <Link href={hrefFor(currentWeekStart)} className="btn-secondary w-full sm:w-auto" aria-label="Current week">
            Current week
          </Link>
          <Link href={hrefFor(addDays(weekStart, 7))} className="btn-secondary w-full sm:w-auto" aria-label="Next week">
            Next week →
          </Link>
        </div>
        <p className="w-full text-xs text-slate-500 sm:ml-auto sm:w-auto">
          Monday through Sunday · times in {BUSINESS_TIMEZONE_LABEL} ({BUSINESS_TIMEZONE})
        </p>
      </div>
    </section>
  );
}
