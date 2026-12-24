import type { Metadata } from "next";
import Link from "next/link";
import { AlertIcon, UserIcon } from "@/components/Icons";
import { NotificationPreferencesForm } from "@/components/NotificationPreferencesForm";
import { ThemeSelector } from "@/components/ThemeSelector";
import { requirePageUser } from "@/lib/auth";
import { getCurrentCompensationRate } from "@/lib/earnings";
import { getNotificationPreferences } from "@/lib/email";
import { formatDate, formatMoney } from "@/lib/format";
import { roleLabel } from "@/lib/roles";
import { PageHeader } from "@/components/PageHeader";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Account Settings" };

export default async function AccountSettingsPage() {
  const user = await requirePageUser();
  const [currentRate, notificationPreferences] = await Promise.all([
    getCurrentCompensationRate(user.id),
    getNotificationPreferences(user.id),
  ]);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Account Settings" description="Your account, appearance and sign-in security." />

      <section className="card mt-6 p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
          <UserIcon className="h-4 w-4 text-slate-400" /> Profile
        </h2>
        <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Name</dt>
            <dd className="mt-1 text-sm text-slate-800">{user.name}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Email</dt>
            <dd className="mt-1 text-sm text-slate-800">{user.email}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Role</dt>
            <dd className="mt-1 text-sm text-slate-800">{roleLabel(user.role)}</dd>
          </div>
        </dl>
      </section>

      <section className="card mt-5 p-5" aria-labelledby="appearance-heading">
        <h2 id="appearance-heading" className="text-base font-semibold text-slate-900">Appearance</h2>
        <p className="mt-2 text-sm text-slate-600">
          Choose how VIP Motors looks. Light and Dark switch the whole app right away. Auto follows your device
          setting and switches with it.
        </p>
        <div className="mt-4">
          <ThemeSelector variant="panel" />
        </div>
      </section>

      <section className="card mt-5 p-5">
        <h2 className="text-base font-semibold text-slate-900">Earnings &amp; Pay</h2>
        <p className="mt-2 text-sm text-slate-600">
          Review your expected earnings, BMV submissions, recorded payments and remaining unpaid balance. Your
          compensation rates are configured by an administrator and keep their effective dates for historical weeks.
        </p>
        {currentRate ? (
          <dl className="mt-4 grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3">
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Hourly Wage</dt>
              <dd className="mt-1 text-sm font-bold text-slate-900">{formatMoney(currentRate.hourly_wage)}/hr</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Pay Per Title</dt>
              <dd className="mt-1 text-sm font-bold text-slate-900">{formatMoney(currentRate.pay_per_title)}/title</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Effective Since</dt>
              <dd className="mt-1 text-sm font-bold text-slate-900">{formatDate(currentRate.effective_start_date)}</dd>
            </div>
          </dl>
        ) : (
          <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
            No compensation rate is currently effective for your account.
          </p>
        )}
        <Link href="/earnings" className="btn-primary mt-4">
          Open Earnings &amp; Pay
        </Link>
      </section>

      <section className="card mt-5 p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
          <AlertIcon className="h-4 w-4 text-slate-400" /> Security &amp; two-factor authentication
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          Set up an authenticator app, manage recovery codes and review your two-factor status.
        </p>
        <Link href="/account/security" className="btn-primary mt-4">
          Open Security &amp; 2FA
        </Link>
      </section>

      <section className="card mt-5 p-5">
        <h2 className="text-base font-semibold text-slate-900">Email Notifications</h2>
        <p className="mt-2 text-sm text-slate-600">
          Choose which noncritical operational emails you receive. Security and account emails are always sent.
        </p>
        <NotificationPreferencesForm initial={notificationPreferences} />
      </section>

      <section className="card mt-5 p-5">
        <h2 className="text-base font-semibold text-slate-900">Password</h2>
        <p className="mt-2 text-sm text-slate-600">
          Use{" "}
          <Link href="/forgot-password" className="inline-flex min-h-[44px] items-center font-semibold text-brand-700 hover:text-brand-600">
            Forgot your password?
          </Link>{" "}
          to request a single-use reset link by email. You can also ask a VIP Motors administrator to issue a recovery
          link from User Management. Reset links expire after 60 minutes and sign out all existing sessions.
        </p>
      </section>
    </div>
  );
}
