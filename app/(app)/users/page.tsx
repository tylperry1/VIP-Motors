import type { Metadata } from "next";
import { UsersManager } from "@/components/UsersManager";
import { requirePageAdmin } from "@/lib/auth";
import { query } from "@/lib/db";
import type { ManagedUser } from "@/lib/users";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage() {
  const currentUser = await requirePageAdmin();
  const users = await query<ManagedUser>(
    "SELECT id, name, email, role, is_active, created_at FROM users ORDER BY created_at ASC",
  );

  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Users</h1>
      <p className="mt-1 text-sm text-slate-500">Manage who can access the title tracker.</p>
      <UsersManager
        users={users.map((user) => ({ ...user, created_at: new Date(user.created_at).toISOString() }))}
        currentUserId={currentUser.id}
      />
    </div>
  );
}
