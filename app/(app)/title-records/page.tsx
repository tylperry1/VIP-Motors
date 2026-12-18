import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { accessHas, loadAccessContext } from "@/lib/access";
import { requirePageUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Title Records" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * Legacy route kept for bookmarks and deep links. Title Records now lives as a
 * view inside the unified Vehicles & Titles module.
 */
export default async function LegacyTitleRecordsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePageUser();
  const access = await loadAccessContext(user);
  if (!accessHas(access, "vehicles:view") && !accessHas(access, "titles:view")) {
    redirect("/dashboard");
  }
  const params = await searchParams;
  const query = new URLSearchParams();
  query.set("view", "title_records");
  for (const [key, value] of Object.entries(params)) {
    if (key === "view") continue;
    if (Array.isArray(value)) value.forEach((entry) => entry && query.append(key, entry));
    else if (value) query.set(key, value);
  }
  redirect(`/vehicles?${query.toString()}`);
}
