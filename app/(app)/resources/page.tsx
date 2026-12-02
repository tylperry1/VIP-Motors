import type { Metadata } from "next";
import { ResourceCenter } from "@/components/resources/ResourceCenter";
import { requirePageUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Resource Center" };

export default async function ResourcesPage() {
  const user = await requirePageUser();
  return <ResourceCenter role={user.role} />;
}
