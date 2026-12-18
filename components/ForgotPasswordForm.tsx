"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertIcon } from "./Icons";

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const payload = (await response.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Unable to submit the request. Please try again.");
        return;
      }
      setMessage(payload.message ?? "If an active account matches that email address, a reset link has been queued.");
      setEmail("");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <h1 className="text-[28px] font-bold tracking-tight text-slate-900">Forgot your password?</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">
        Enter your work email address. If an active account matches, we will queue a single-use reset link that expires in 60 minutes.
      </p>
      {error ? (
        <div role="alert" className="mt-5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
      {message ? (
        <div role="status" className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          {message}
        </div>
      ) : null}
      <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
        <div>
          <label htmlFor="email" className="label">Work email</label>
          <input
            id="email"
            type="email"
            className="input"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@vipmotors.com"
          />
        </div>
        <button type="submit" className="btn-primary w-full" disabled={submitting}>
          {submitting ? "Submitting…" : "Send Reset Link"}
        </button>
      </form>
      <p className="mt-4 text-xs leading-relaxed text-slate-500">
        Still unable to sign in? Ask a VIP Motors administrator to issue a recovery link from User Management.
      </p>
      <Link href="/login" className="btn-secondary mt-4 w-full">Back to Sign In</Link>
    </div>
  );
}
