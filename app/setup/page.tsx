import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { AuthShell } from "@/components/AuthShell";
import { SetupForm } from "@/components/SetupForm";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "First-time Setup" };

export default async function SetupPage() {
  const [{ count }] = await query<{ count: number }>("SELECT COUNT(*)::int AS count FROM users");
  if (count > 0) redirect("/login");

  return (
    <AuthShell>
      <SetupForm />
    </AuthShell>
  );
}
