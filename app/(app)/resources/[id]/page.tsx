import type { Metadata } from "next";
import { ResourceDetail } from "@/components/resources/ResourceDetail";
import { requirePageUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Resource" };

type Params = { params: Promise<{ id: string }> };

export default async function ResourceDetailPage({ params }: Params) {
  const user = await requirePageUser();
  const { id } = await params;
  return <ResourceDetail id={id} role={user.role} />;
}
