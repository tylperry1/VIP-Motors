import type { Metadata } from "next";
import { ResourceManager } from "@/components/resources/ResourceManager";
import { requirePageAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Manage resources" };

export default async function ManageResourcesPage() {
  await requirePageAdmin();
  return <ResourceManager />;
}
