import Link from "next/link";
import type { CustomerActivity } from "@/lib/customer-activity";
import { formatDateTime } from "@/lib/format";

function relatedHref(metadata: Record<string, unknown> | null): { href: string; label: string } | null {
  if (!metadata) return null;
  const vehicleId = metadata.vehicle_id ?? metadata.vehicleId;
  if (typeof vehicleId === "string" && vehicleId.length === 36) {
    return { href: `/vehicles/${vehicleId}`, label: "Open vehicle" };
  }
  const transferId = metadata.transfer_id ?? metadata.transferId;
  if (typeof transferId === "string" && transferId.length === 36) {
    return { href: `/transfers/${transferId}`, label: "Open title transfer" };
  }
  const expenseId = metadata.expense_id ?? metadata.expenseId;
  if (typeof expenseId === "string" && expenseId.length === 36) {
    return { href: `/expenses/${expenseId}`, label: "Open expense" };
  }
  return null;
}

export function CustomerActivityTimeline({ activities }: { activities: CustomerActivity[] }) {
  return (
    <section className="mt-5" aria-label="Activity" data-customer-activity-workspace>
      <div>
        <h2 className="text-lg font-bold text-slate-900">Activity</h2>
        <p className="mt-1 text-sm text-slate-500">Chronological history of customer changes, deals, vehicles, title transfers, documents, expenses and notes.</p>
      </div>
      {activities.length === 0 ? (
        <div className="card mt-4 p-6 text-sm text-slate-500">No activity recorded yet.</div>
      ) : (
        <ol className="card mt-4 divide-y divide-slate-100 px-4 sm:px-5" data-customer-activity-list>
          {activities.map((activity) => {
            const related = relatedHref(activity.metadata);
            return (
              <li key={activity.id} className="flex gap-3 py-3">
                <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-500" />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm text-slate-800">{activity.description}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {formatDateTime(activity.created_at)}
                    {activity.actor_name ? ` · ${activity.actor_name}` : ""}
                  </p>
                  {related ? (
                    <Link href={related.href} className="mt-1 inline-flex text-xs font-semibold text-brand-700 hover:text-brand-600">
                      {related.label} →
                    </Link>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
