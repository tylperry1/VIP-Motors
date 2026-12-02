import { statusLabel, statusTone } from "@/lib/constants";

const TONE_CLASSES: Record<string, string> = {
  yellow: "bg-amber-100 text-amber-800 ring-amber-200",
  blue: "bg-blue-100 text-blue-800 ring-blue-200",
  red: "bg-red-100 text-red-700 ring-red-200",
  green: "bg-emerald-100 text-emerald-800 ring-emerald-200",
};

export function StatusBadge({ status, className = "" }: { status: string; className?: string }) {
  const tone = statusTone(status);
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset ${TONE_CLASSES[tone]} ${className}`}
    >
      {statusLabel(status)}
    </span>
  );
}
