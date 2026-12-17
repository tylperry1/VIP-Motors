import { AppShell } from "@/components/AppShell";
import { requirePageUser } from "@/lib/auth";
import { readGlobalLocationSelection } from "@/lib/location-filter";

export const dynamic = "force-dynamic";
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const { selection, locations } = await readGlobalLocationSelection();
  return (
    <AppShell user={user} initialLocationValue={selection.value} locationOptions={locations}>
      {children}
    </AppShell>
  );
}
