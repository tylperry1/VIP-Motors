"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge } from "./Badge";

export type PriorityQueueItem = {
  id: string;
  bucket: "urgent" | "awaiting" | "follow_up" | "exception";
  priorityRank: number;
  priorityLabel: "Critical" | "High" | "Medium" | "Routine";
  issue: string;
  vehicleLabel: string;
  vinMasked: string;
  transactionType: string;
  status: string;
  assignedEmployee: string;
  assignedEmployeeId: string | null;
  dealership: string;
  issueType: string;
  nextAction: string;
  dueDate: string | null;
  dueKind: "internal" | "follow_up" | "customer" | null;
  dueText: string;
  href: string;
};

type Metric = {
  key: "urgent" | "awaiting" | "follow_up" | "exception";
  label: string;
  value: number;
  href: string;
  tone: string;
};

function workTone(label: PriorityQueueItem["priorityLabel"]): "red" | "yellow" | "blue" | "slate" {
  if (label === "Critical") return "red";
  if (label === "High") return "yellow";
  if (label === "Medium") return "blue";
  return "slate";
}

function optionList(items: PriorityQueueItem[], key: "dealership" | "assignedEmployeeId" | "issueType") {
  const values = new Map<string, string>();
  for (const item of items) {
    if (key === "assignedEmployeeId") {
      if (item.assignedEmployeeId) values.set(item.assignedEmployeeId, item.assignedEmployee);
    } else {
      const value = item[key] || "Unassigned";
      values.set(value, value);
    }
  }
  return Array.from(values.entries())
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function PriorityWorkQueue({
  items,
  metrics,
  supervisor,
}: {
  items: PriorityQueueItem[];
  metrics: Metric[];
  supervisor: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const [dealership, setDealership] = useState("");
  const [employee, setEmployee] = useState("");
  const [issueType, setIssueType] = useState("");
  const [urgency, setUrgency] = useState("");
  const [sort, setSort] = useState<"priority" | "due" | "vehicle" | "dealership">("priority");

  const dealerships = useMemo(() => optionList(items, "dealership"), [items]);
  const employees = useMemo(() => optionList(items, "assignedEmployeeId"), [items]);
  const issueTypes = useMemo(() => optionList(items, "issueType"), [items]);

  const filtered = useMemo(() => {
    const result = items.filter((item) => {
      if (dealership && (item.dealership || "Unassigned") !== dealership) return false;
      if (employee && (item.assignedEmployeeId ?? "") !== employee) return false;
      if (issueType && (item.issueType || "") !== issueType) return false;
      if (urgency && item.bucket !== urgency) return false;
      return true;
    });
    return [...result].sort((a, b) => {
      if (sort === "due") {
        const dueA = a.dueDate || "9999-12-31";
        const dueB = b.dueDate || "9999-12-31";
        if (dueA !== dueB) return dueA.localeCompare(dueB);
        return b.priorityRank - a.priorityRank;
      }
      if (sort === "vehicle") return a.vehicleLabel.localeCompare(b.vehicleLabel);
      if (sort === "dealership") {
        const byDealership = a.dealership.localeCompare(b.dealership);
        return byDealership !== 0 ? byDealership : b.priorityRank - a.priorityRank;
      }
      if (b.priorityRank !== a.priorityRank) return b.priorityRank - a.priorityRank;
      const dueA = a.dueDate || "9999-12-31";
      const dueB = b.dueDate || "9999-12-31";
      if (dueA !== dueB) return dueA.localeCompare(dueB);
      return a.vehicleLabel.localeCompare(b.vehicleLabel);
    });
  }, [items, dealership, employee, issueType, urgency, sort]);

  const visible = showAll ? filtered : filtered.slice(0, 5);
  const hasFilters = Boolean(dealership || employee || issueType || urgency);

  function clearFilters() {
    setDealership("");
    setEmployee("");
    setIssueType("");
    setUrgency("");
    setSort("priority");
  }

  return (
    <div className="p-3 sm:p-4" data-priority-work="1">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-work-summary="1">
        {metrics.map((metric) => (
          <Link
            key={metric.key}
            href={metric.href}
            data-work-metric={metric.key}
            aria-label={`Open ${metric.label} title work`}
            className={`block rounded-lg border px-3 py-2 transition-colors hover:border-brand-400 hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 ${metric.tone}`}
          >
            <p className="text-[10px] font-semibold uppercase tracking-wide opacity-75">{metric.label}</p>
            <p className="mt-0.5 flex items-end justify-between gap-1 text-xl font-extrabold tabular-nums">
              {metric.value}
              <span className="text-[10px] font-semibold opacity-70">Open →</span>
            </p>
          </Link>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-priority-filters="1">
        <div>
          <label htmlFor="priority-dealership" className="label">Dealership</label>
          <select id="priority-dealership" className="input input-sm" value={dealership} onChange={(event) => setDealership(event.target.value)}>
            <option value="">All dealerships</option>
            {dealerships.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </div>
        {supervisor ? (
          <div>
            <label htmlFor="priority-employee" className="label">Employee</label>
            <select id="priority-employee" className="input input-sm" value={employee} onChange={(event) => setEmployee(event.target.value)}>
              <option value="">All employees</option>
              {employees.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
        ) : null}
        <div>
          <label htmlFor="priority-issue" className="label">Issue type</label>
          <select id="priority-issue" className="input input-sm" value={issueType} onChange={(event) => setIssueType(event.target.value)}>
            <option value="">All issues</option>
            {issueTypes.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="priority-urgency" className="label">Urgency</label>
          <select id="priority-urgency" className="input input-sm" value={urgency} onChange={(event) => setUrgency(event.target.value)}>
            <option value="">Any urgency</option>
            <option value="urgent">Urgent</option>
            <option value="awaiting">Needs Action</option>
            <option value="follow_up">Follow-ups</option>
            <option value="exception">Exceptions</option>
          </select>
        </div>
        <div>
          <label htmlFor="priority-sort" className="label">Sort</label>
          <select id="priority-sort" className="input input-sm" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
            <option value="priority">Priority</option>
            <option value="due">Due date</option>
            <option value="vehicle">Vehicle</option>
            <option value="dealership">Dealership</option>
          </select>
        </div>
        <div className="flex items-end">
          <button type="button" className="btn-secondary btn-sm w-full" onClick={clearFilters} disabled={!hasFilters && sort === "priority"}>
            Clear filters
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-slate-200 px-4 py-5 text-center text-sm text-slate-500">
          {items.length === 0 ? "No active work needs attention right now." : "No priority work matches these filters."}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100" data-work-list="1" aria-label="Next actions">
          {visible.map((item) => (
            <li key={item.id} className="py-3 first:pt-0 last:pb-0" data-work-item={item.bucket} data-priority-item={item.issueType}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={workTone(item.priorityLabel)}>{item.priorityLabel}</Badge>
                    <span className="text-sm font-bold text-slate-900">{item.issue}</span>
                    {item.dueText ? (
                      <span className={`text-xs font-semibold ${item.dueKind === "customer" && item.priorityLabel === "Critical" ? "text-red-700" : "text-slate-600"}`}>
                        {item.dueText}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 break-words text-sm font-semibold text-slate-900">{item.vehicleLabel}</p>
                  <p className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-500">
                    <span className="font-mono">VIN {item.vinMasked}</span>
                    <span>· {item.transactionType}</span>
                    <span>· {item.status}</span>
                    <span>· Assigned: {item.assignedEmployee}</span>
                    <span>· {item.dealership}</span>
                  </p>
                  <p className="mt-1 text-xs font-medium text-slate-700">Next: {item.nextAction}</p>
                </div>
                <Link href={item.href} data-priority-link={item.id} className="btn-secondary btn-sm shrink-0" aria-label={`Open ${item.vehicleLabel}`}>
                  Open
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <p className="text-xs text-slate-500">
          Showing {visible.length} of {filtered.length} priority item{filtered.length === 1 ? "" : "s"}
          {hasFilters ? ` (${items.length} total)` : ""}.
        </p>
        {filtered.length > 5 ? (
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => setShowAll((current) => !current)}
            data-priority-show-all
            aria-expanded={showAll}
          >
            {showAll ? "Show Top 5" : `Show All (${filtered.length})`}
          </button>
        ) : null}
      </div>
    </div>
  );
}
