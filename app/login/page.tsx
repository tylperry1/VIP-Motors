import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { AuthShell } from "@/components/AuthShell";
import { LoginForm } from "@/components/LoginForm";
import { getCurrentUser } from "@/lib/auth";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Sign In" };

export default async function LoginPage() {
  const currentUser = await getCurrentUser();
  if (currentUser) redirect("/dashboard");

  const [{ count }] = await query<{ count: number }>("SELECT COUNT(*)::int AS count FROM users");
  if (count === 0) redirect("/setup");

  return (
    <AuthShell>
      <LoginForm />
    </AuthShell>
  );
}
