import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/AuthShell";
import { ResetPasswordForm } from "@/components/ResetPasswordForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Reset Password" };

type SearchParams = Promise<{ token?: string }>;

export default async function ResetPasswordPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const token = params.token ?? "";

  return (
    <AuthShell>
      {token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-slate-900">Reset Password</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            This page needs a valid reset link. Ask a VIP Motors administrator to generate one for you from the Users
            screen.
          </p>
          <Link href="/login" className="btn-primary mt-6 w-full">
            Back to Sign In
          </Link>
        </div>
      )}
    </AuthShell>
  );
}
