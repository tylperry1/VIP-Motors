import Link from "next/link";
import {
  CarIcon,
  FileIcon,
  MapPinIcon,
  ReceiptIcon,
  ScanIcon,
  SendIcon,
  UsersIcon,
} from "./Icons";
import { QrScannerButton } from "./VehicleQrScanner";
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
  scan: ScanIcon,
};

/** Consistent quick-action toolbar shared by the dashboard and operational pages. */
export function QuickActions({ permissions, className = "" }: { permissions: string[]; className?: string }) {
  const actions = buildQuickActions(permissions);
  if (actions.length === 0) return null;
  return (
    <section className={`card px-3 py-3 sm:px-4 ${className}`} aria-label="Quick actions" data-quick-actions="1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Quick Actions</span>
        {actions.map((action, index) => {
          const Icon = ICONS[action.icon];
          if (action.kind === "scan") {
            return (
              <QrScannerButton
                key={action.label}
                quickActionLabel={action.label}
                className={`${index === 0 ? "btn-primary" : "btn-secondary"} btn-sm`}
              />
            );
          }
          return (
            <Link
              key={action.label}
              href={action.href}
              className={`${index === 0 ? "btn-primary" : "btn-secondary"} btn-sm`}
              data-quick-action={action.label}
            >
              <Icon />
              {action.label}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
