import type { Metadata } from "next";
import { TimesheetClient } from "@/components/TimesheetClient";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { resolveLocationFilter } from "@/lib/location-filter";
import { canSupervise } from "@/lib/roles";
import { getActiveEntry } from "@/lib/timesheet";
import { validDateParam } from "@/lib/validation";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Timesheet" };

type SearchParams = Promise<{ userId?: string; from?: string; to?: string; locations?: string | string[] }>;

export default async function TimesheetPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const location = await resolveLocationFilter(params.locations);
  const supervise = canSupervise(user.role);
  const users = supervise
    ? await query<{ id: string; name: string }>(
        "SELECT id, name FROM users WHERE is_active = true ORDER BY lower(name)",
      )
    : [{ id: user.id, name: user.name }];
  const from = validDateParam(params.from);
  const to = validDateParam(params.to);
  const requestedUserId = typeof params.userId === "string" ? params.userId : "";
  const initialUserId =
    supervise && requestedUserId && users.some((entry) => entry.id === requestedUserId)
      ? requestedUserId
      : user.id;
  const activeEntry = await getActiveEntry(user.id);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Timesheet"
        description={`Quick clock in and clock out, manual entries, corrections with an audit history, and Excel export. Showing ${location.label}.`}
      />
      <div className="mt-5 sm:mt-6">
        <TimesheetClient
          currentUser={{ id: user.id, name: user.name, role: user.role }}
          users={users}
          canSupervise={supervise}
          initialUserId={initialUserId}
          initialFrom={from || undefined}
          initialTo={to || undefined}
          initialActive={activeEntry}
          serverNowIso={new Date().toISOString()}
          locations={location.locations}
          initialLocationTokens={location.pageTokens}
          defaultClockLocationId={location.selection.locationId}
          scopeLabel={location.label}
        />
      </div>
    </div>
  );
}
