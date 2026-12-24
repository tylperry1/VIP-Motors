import type { ReactNode } from "react";

/**
 * Shared page header for every module. Uses the same title, description and
 * action alignment so pages read as one platform.
 */
export function PageHeader({
  title,
  description,
  eyebrow,
  actions,
  className = "",
}: {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={`flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between ${className}`}>
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand-600">{eyebrow}</p>
        ) : null}
        <h1 className="page-title break-words">{title}</h1>
        {description ? <div className="page-subtitle break-words">{description}</div> : null}
      </div>
      {actions ? (
        <div className="action-group w-full sm:w-auto sm:shrink-0 sm:justify-end">{actions}</div>
      ) : null}
    </header>
  );
}
