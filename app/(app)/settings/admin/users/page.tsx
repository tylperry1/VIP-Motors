import type { Metadata } from "next";
import { UsersPermissionsConsole } from "@/components/admin/users/UsersPermissionsConsole";
import { requirePagePermission } from "@/lib/auth";
import { loadAccessContext } from "@/lib/access";
import { query } from "@/lib/db";
import { listManagedUsers } from "@/lib/user-management";
import { PageHeader } from "@/components/PageHeader";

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
      <PageHeader
        className="mb-4"
        eyebrow="Administration"
        title="Users &amp; Permissions"
        description="Add dealership employees, assign roles and dealership locations, manage permissions and review user activity."
      />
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
