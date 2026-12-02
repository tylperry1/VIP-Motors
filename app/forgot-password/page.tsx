import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/AuthShell";

export const metadata: Metadata = { title: "Forgot Password" };

export default function ForgotPasswordPage() {
  return (
    <AuthShell>
      <h1 className="text-[28px] font-bold tracking-tight text-slate-900">Forgot your password?</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">
        Accounts are managed by VIP Motors administrators. Ask an administrator to open the Users screen and generate a
        password reset link for you.
      </p>
      <p className="mt-3 text-sm leading-relaxed text-slate-600">
        The link is valid for 60 minutes and can be used once. You will then set your own password.
      </p>
      <Link href="/login" className="btn-primary mt-6 w-full">
        Back to Sign In
      </Link>
    </AuthShell>
  );
}
