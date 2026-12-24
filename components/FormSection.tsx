import type { ReactNode } from "react";

/** Shared card wrapper for data-entry forms and filter forms. */
export function FormCard({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`form-card ${className}`}>{children}</div>;
}

/** Grouped, titled section inside a long form. */
export function FormSection({
  title,
  description,
  children,
  className = "",
}: {
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`form-section ${className}`}>
      {title ? <h3 className="form-section-title">{title}</h3> : null}
      {description ? <p className="form-section-description">{description}</p> : null}
      <div className={title || description ? "mt-3 form-stack" : "form-stack"}>{children}</div>
    </section>
  );
}

/** Shared save and cancel row for forms. */
export function FormActions({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`form-actions ${className}`}>{children}</div>;
}
