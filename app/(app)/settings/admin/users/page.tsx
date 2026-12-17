import type { Metadata } from "next";
import { UsersPermissionsConsole } from "@/components/admin/users/UsersPermissionsConsole";
import { requirePagePermission } from "@/lib/auth";
import { loadAccessContext } from "@/lib/access";
import { query } from "@/lib/db";
import { listManagedUsers } from "@/lib/user-management";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Users & Permissions" };

export default async function UsersPermissionsPage() {
  const currentUser = await requirePagePermission("users:view");
  const access = await loadAccessContext(currentUser);
  const { users, roles } = await listManagedUsers();
  const locations = await query<{ id: string; name: string }>(
    `SELECT id, name FROM locations
      WHERE active = true AND is_dealership = true
        ${access.allLocations ? "" : "AND id = ANY($1::uuid[])"}
      ORDER BY name`,
    access.allLocations ? [] : [access.locationIds],
  );
  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-brand-600">Administration</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Users &amp; Permissions</h1>
        <p className="mt-1 text-sm text-slate-500">
          Add dealership employees, assign roles and dealership locations, manage permissions and review user activity.
        </p>
      </div>
      <UsersPermissionsConsole
        initialUsers={users}
        initialRoles={roles}
        locations={locations}
        actorRole={access.roleKey}
        actorId={currentUser.id}
      />
    </div>
  );
}
