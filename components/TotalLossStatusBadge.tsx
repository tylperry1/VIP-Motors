import { totalLossStatusLabel, totalLossStatusTone } from "@/lib/constants";

const TONE_CLASSES: Record<string, string> = {
  slate: "bg-slate-100 text-slate-700 ring-slate-200",
  yellow: "bg-amber-100 text-amber-800 ring-amber-200",
  blue: "bg-blue-100 text-blue-800 ring-blue-200",
  purple: "bg-violet-100 text-violet-800 ring-violet-200",
  green: "bg-emerald-100 text-emerald-800 ring-emerald-200",
};

export function TotalLossStatusBadge({ status, className = "" }: { status: string; className?: string }) {
  const tone = totalLossStatusTone(status);
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset ${TONE_CLASSES[tone]} ${className}`}
    >
      {totalLossStatusLabel(status)}
    </span>
  );
}
