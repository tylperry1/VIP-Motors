import { AppShell } from "@/components/AppShell";
import { getThemePreference } from "@/lib/appearance";
import { requirePageUser } from "@/lib/auth";
import { loadAccessContext } from "@/lib/access";
import { readGlobalLocationSelection } from "@/lib/location-filter";

export const dynamic = "force-dynamic";
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const [access, { selection, locations }, themePreference] = await Promise.all([
    loadAccessContext(user),
    readGlobalLocationSelection(),
    getThemePreference(user.id),
  ]);
  return (
    <AppShell
      user={{ ...user, permissions: Array.from(access.permissions) }}
      initialLocationValue={selection.value}
      locationOptions={locations}
      themePreference={themePreference}
    >
      {children}
    </AppShell>
  );
}
