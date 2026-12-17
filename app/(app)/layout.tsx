import { AppShell } from "@/components/AppShell";
import { requirePageUser } from "@/lib/auth";
import { loadAccessContext } from "@/lib/access";
import { readGlobalLocationSelection } from "@/lib/location-filter";

export const dynamic = "force-dynamic";
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  const { selection, locations } = await readGlobalLocationSelection();
  return (
    <AppShell
      user={{ ...user, permissions: Array.from(access.permissions) }}
      initialLocationValue={selection.value}
      locationOptions={locations}
    >
      {children}
    </AppShell>
  );
}
