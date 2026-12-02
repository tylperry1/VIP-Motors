import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChecklistRunner } from "@/components/checklists/ChecklistRunner";
import { requirePageUser } from "@/lib/auth";
import { getChecklist } from "@/lib/checklists";
import { isAdminRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ key: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { key } = await params;
  const checklist = await getChecklist(key);
  return { title: checklist ? checklist.title : "Checklist" };
}

export default async function ChecklistDetailPage({ params }: Params) {
  const user = await requirePageUser();
  const { key } = await params;
  const checklist = await getChecklist(key);
  if (!checklist) notFound();

  return <ChecklistRunner checklist={checklist} isAdmin={isAdminRole(user.role)} />;
}
