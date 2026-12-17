export function BmvProgress({
  completed,
  total,
  percent,
  label,
  compact = false,
}: {
  completed: number;
  total: number;
  percent?: number;
  label?: string;
  compact?: boolean;
}) {
  const computed = typeof percent === "number" ? percent : total === 0 ? 100 : Math.round((completed / total) * 100);
  const safePercent = Math.max(0, Math.min(100, computed));
  const text = label ?? `${completed} of ${total} required document${total === 1 ? "" : "s"} completed — ${safePercent}%`;
  return (
    <div className={compact ? "" : "mt-2"}>
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
        <span className="min-w-0 break-words">{text}</span>
        <span className="shrink-0 font-bold text-slate-900">{safePercent}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={safePercent}
        aria-label={text}
        className={`mt-1.5 w-full overflow-hidden rounded-full bg-slate-200 ${compact ? "h-1.5" : "h-2.5"}`}
      >
        <div
          className={`h-full rounded-full transition-all ${safePercent >= 100 ? "bg-emerald-500" : "bg-brand-500"}`}
          style={{ width: `${safePercent}%` }}
        />
      </div>
    </div>
  );
}
