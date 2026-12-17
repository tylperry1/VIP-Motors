import Link from "next/link";
import { Badge } from "./Badge";
import { BmvProgress } from "./BmvProgress";
import { BMV_WORKFLOW_STATUSES } from "@/lib/constants";
import { bmvLocationLabel, bmvSnapshotToLocation } from "@/lib/bmv-location-format";
import { formatDateTime } from "@/lib/format";
import type { BmvWorkflowListItem } from "@/lib/bmv-documents";

export function BmvWorkflowSummaryList({
  workflows,
  emptyText = "No BMV workflows yet.",
  showVehicle = false,
}: {
  workflows: BmvWorkflowListItem[];
  emptyText?: string;
  showVehicle?: boolean;
}) {
  if (workflows.length === 0) {
    return <p className="mt-3 text-sm text-slate-500">{emptyText}</p>;
  }
  return (
    <div className="mt-3 space-y-3">
      {workflows.map((workflow) => {
        const percent =
          workflow.required_total === 0
            ? 100
            : Math.round((workflow.required_completed / workflow.required_total) * 100);
        const bmvOffice = bmvSnapshotToLocation(workflow);
        return (
          <article key={workflow.id} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <Link
                  href={`/bmv-documents/workflows/${workflow.id}`}
                  className="inline-flex min-h-[44px] items-center break-words text-base font-bold text-slate-900 hover:text-brand-700"
                >
                  {workflow.template_name}
                </Link>
                <p className="mt-0.5 text-xs text-slate-500">
                  {workflow.workflow_number} · {workflow.state_name || workflow.state_code} · {workflow.transaction_type}
                </p>
              </div>
              <Badge tone={BMV_WORKFLOW_STATUSES.tone(workflow.status)}>
                {BMV_WORKFLOW_STATUSES.label(workflow.status)}
              </Badge>
            </div>

            <BmvProgress
              completed={workflow.required_completed}
              total={workflow.required_total}
              percent={percent}
              compact
            />

            <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 text-sm min-[380px]:grid-cols-2">
              {showVehicle ? (
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Vehicle / VIN</dt>
                  <dd className="mt-0.5 break-words text-slate-700">
                    {[workflow.vehicle_year, workflow.vehicle_make, workflow.vehicle_model].filter(Boolean).join(" ") || "—"}
                    {workflow.vin ? <span className="block break-all font-mono text-xs text-slate-500">{workflow.vin}</span> : null}
                  </dd>
                </div>
              ) : null}
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Assigned employee</dt>
                <dd className="mt-0.5 break-words text-slate-700">{workflow.assigned_user_name || "Unassigned"}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">BMV office</dt>
                <dd className="mt-0.5 break-words text-slate-700">
                  {bmvOffice ? bmvLocationLabel(bmvOffice) : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Last updated</dt>
                <dd className="mt-0.5 text-slate-700">{formatDateTime(workflow.updated_at)}</dd>
              </div>
            </dl>

            <Link href={`/bmv-documents/workflows/${workflow.id}`} className="btn-secondary mt-3 w-full sm:w-auto">
              Open workflow
            </Link>
          </article>
        );
      })}
    </div>
  );
}
