import type { Metadata } from "next";
import { TimesheetClient } from "@/components/TimesheetClient";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { canSupervise } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Timesheet" };

export default async function TimesheetPage() {
  const user = await requirePageUser();
  const supervise = canSupervise(user.role);
  const users = supervise
    ? await query<{ id: string; name: string }>(
        "SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name)",
      )
    : [{ id: user.id, name: user.name }];

  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Timesheet</h1>
      <p className="mt-1 text-sm text-slate-500">
        Personal clock in and clock out, manual entries, corrections with an audit history, and Excel export.
      </p>
      <div className="mt-6">
        <TimesheetClient
          currentUser={{ id: user.id, name: user.name, role: user.role }}
          users={users}
          canSupervise={supervise}
        />
      </div>
    </div>
  );
}
