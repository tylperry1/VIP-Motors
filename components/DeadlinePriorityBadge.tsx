import { DEADLINE_PRIORITY_META, type DeadlinePriority } from "@/lib/title-deadline-calc";

export function DeadlinePriorityBadge({
  priority,
  size = "md",
  className = "",
}: {
  priority: DeadlinePriority;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const meta = DEADLINE_PRIORITY_META[priority];
  const sizeClass =
    size === "lg"
      ? "px-4 py-1.5 text-sm"
      : size === "sm"
        ? "px-2 py-0.5 text-[10px]"
        : "px-2.5 py-1 text-xs";
  return (
    <span
      className={`inline-flex max-w-full items-center justify-center rounded-full font-extrabold uppercase tracking-wide ${sizeClass} ${meta.badgeClassName} ${className}`}
    >
      <span className="break-words text-center leading-tight">{meta.shortLabel}</span>
    </span>
  );
}
