import { TITLE_TRANSACTION_TYPES } from "@/lib/constants";
import { formatLongDate } from "@/lib/format";

type StatusTone = "green" | "amber" | "red" | "gray";

const TONE_STYLES: Record<StatusTone, { dot: string; label: string }> = {
  green: { dot: "bg-emerald-500 ring-emerald-100", label: "Received or completed" },
  amber: { dot: "bg-amber-500 ring-amber-100", label: "In transit or awaiting action" },
  red: { dot: "bg-red-500 ring-red-100", label: "Issue or overdue" },
  gray: { dot: "bg-slate-400 ring-slate-100", label: "Unknown or not yet recorded" },
};

function titleStatusTone(titleStatus: string | null | undefined): StatusTone {
  if (titleStatus === "issue") return "red";
  if (titleStatus === "in_house" || titleStatus === "completed") return "green";
  if (
    titleStatus === "waiting_to_receive" ||
    titleStatus === "sent_out" ||
    titleStatus === "at_bmv" ||
    titleStatus === "with_dealer" ||
    titleStatus === "with_customer"
  ) {
    return "amber";
  }
  return "gray";
}

function vehicleLocationTone(location: string | null | undefined): StatusTone {
  if (!location || !location.trim()) return "gray";
  if (/vip motors|vip cincy/i.test(location)) return "green";
  return "amber";
}

function activityTone(transactionType: string, titleStatus: string | null | undefined): StatusTone {
  if (titleStatus === "issue") return "red";
  if (
    transactionType === "title_received" ||
    transactionType === "bmv_return" ||
    transactionType === "customer_title_transfer"
  ) {
    return "green";
  }
  if (
    transactionType === "title_sent" ||
    transactionType === "dealer_handoff" ||
    transactionType === "bmv_submission" ||
    transactionType === "title_correction" ||
    transactionType === "title_reassignment"
  ) {
    return "amber";
  }
  return "gray";
}

function SummaryCard({
  href,
  label,
  value,
  empty,
  tone,
  isEmpty = false,
}: {
  href: string;
  label: string;
  value: string;
  empty: string;
  tone: StatusTone;
  isEmpty?: boolean;
}) {
  const style = TONE_STYLES[tone];
  return (
    <a
      href={href}
      className="group block rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-card transition-colors hover:border-brand-300 hover:bg-brand-50/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
      title={`${label}: ${isEmpty ? empty : value}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 group-hover:text-slate-700">
          {label}
        </span>
        <span
          className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ring-4 ${style.dot}`}
          role="img"
          aria-label={`Status: ${style.label}`}
          title={style.label}
        />
      </div>
      <p
        className={`mt-2 break-words text-base font-semibold leading-snug ${
          isEmpty ? "text-slate-400" : "text-slate-900"
        }`}
      >
        {isEmpty ? empty : value}
      </p>
    </a>
  );
}

/**
 * Compact four-field summary. Props come directly from the saved vehicle,
 * title record and transaction list, so the records remain the only source of truth.
 */
export function VehicleStatusSummary({
  vehicleLocation,
  titleLocation,
  titleHolder,
  titleStatus,
  latestActivity,
}: {
  vehicleLocation: string | null | undefined;
  titleLocation: string | null | undefined;
  titleHolder: string | null | undefined;
  titleStatus: string | null | undefined;
  latestActivity: { transaction_type: string; transaction_date: string } | null;
}) {
  const hasVehicleLocation = Boolean(vehicleLocation && vehicleLocation.trim());
  const hasTitleLocation = Boolean(titleLocation && titleLocation.trim());
  const hasTitleHolder = Boolean(titleHolder && titleHolder.trim());
  const titleTone = titleStatusTone(titleStatus);

  const lastActivityValue = latestActivity
    ? `${formatLongDate(latestActivity.transaction_date)} — ${TITLE_TRANSACTION_TYPES.label(latestActivity.transaction_type)}`
    : "";

  return (
    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Vehicle and title status summary">
      <SummaryCard
        href="#vehicle-information"
        label="Vehicle location"
        value={vehicleLocation ?? ""}
        empty="Not recorded"
        tone={vehicleLocationTone(vehicleLocation)}
        isEmpty={!hasVehicleLocation}
      />
      <SummaryCard
        href="#title-management"
        label="Title location"
        value={titleLocation ?? ""}
        empty="Not recorded"
        tone={hasTitleLocation ? titleTone : "gray"}
        isEmpty={!hasTitleLocation}
      />
      <SummaryCard
        href="#title-management"
        label="Current title holder"
        value={titleHolder ?? ""}
        empty="Not recorded"
        tone={hasTitleHolder ? titleTone : "gray"}
        isEmpty={!hasTitleHolder}
      />
      <SummaryCard
        href="#title-history"
        label="Last activity"
        value={lastActivityValue}
        empty="No activity recorded"
        tone={latestActivity ? activityTone(latestActivity.transaction_type, titleStatus) : "gray"}
        isEmpty={!latestActivity}
      />
    </div>
  );
}
