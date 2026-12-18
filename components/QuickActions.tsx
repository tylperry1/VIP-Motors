import Link from "next/link";
import {
  CarIcon,
  FileIcon,
  MapPinIcon,
  ReceiptIcon,
  SendIcon,
  UsersIcon,
} from "./Icons";
import { buildQuickActions, type NavIconKey } from "@/lib/navigation";

const ICONS: Record<NavIconKey, ({ className }: { className?: string }) => React.ReactNode> = {
  dashboard: FileIcon,
  car: CarIcon,
  users: UsersIcon,
  file: FileIcon,
  pin: MapPinIcon,
  clock: ReceiptIcon,
  calendar: ReceiptIcon,
  receipt: ReceiptIcon,
  send: SendIcon,
  settings: FileIcon,
  trash: ReceiptIcon,
};

/** Contextual quick actions shared by dashboard and operational pages. */
export function QuickActions({ permissions, className = "" }: { permissions: string[]; className?: string }) {
  const actions = buildQuickActions(permissions);
  if (actions.length === 0) return null;
  return (
    <section className={`card px-3 py-2.5 sm:px-4 ${className}`} aria-label="Quick actions" data-quick-actions="1">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Quick Actions</span>
        {actions.map((action) => {
          const Icon = ICONS[action.icon];
          return (
            <Link key={action.label} href={action.href} className="btn-secondary btn-sm" data-quick-action={action.label}>
              <Icon />
              {action.label}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
