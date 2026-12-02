"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertIcon, EyeIcon } from "./Icons";

type Step = "credentials" | "code";

export function LoginForm() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("credentials");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [challenge, setChallenge] = useState("");
  const [code, setCode] = useState("");
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function goTo(target: string | undefined) {
    router.replace(target && target.startsWith("/") ? target : "/vehicles");
    router.refresh();
  }

  async function handleCredentials(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        mfaRequired?: boolean;
        challenge?: string;
        redirectTo?: string;
      };
      if (!response.ok) {
        setError(data.error ?? "Unable to sign in.");
        return;
      }
      if (data.mfaRequired && data.challenge) {
        setChallenge(data.challenge);
        setCode("");
        setRecoveryCode("");
        setUseRecoveryCode(false);
        setStep("code");
        return;
      }
      goTo(data.redirectTo);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/login/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          useRecoveryCode ? { challenge, recoveryCode } : { challenge, code },
        ),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; redirectTo?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to verify that code.");
        return;
      }
      goTo(data.redirectTo);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function restart() {
    setStep("credentials");
    setChallenge("");
    setCode("");
    setRecoveryCode("");
    setError(null);
  }

  const errorBanner = error ? (
    <div
      role="alert"
      className="mt-6 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
    >
      <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{error}</span>
    </div>
  ) : null;

  if (step === "code") {
    return (
      <div>
        <h1 className="text-[28px] font-bold tracking-tight text-slate-900">Two-factor verification</h1>
        <p className="mt-1 text-sm text-slate-500">
          {useRecoveryCode
            ? "Enter one of the recovery codes you saved when you enabled two-factor."
            : "Enter the 6-digit code from your authenticator app."}
        </p>

        {errorBanner}

        <form onSubmit={handleCode} className="mt-6 space-y-4" noValidate>
          {useRecoveryCode ? (
            <div>
              <label htmlFor="recoveryCode" className="sr-only">
                Recovery code
              </label>
              <input
                id="recoveryCode"
                name="recoveryCode"
                autoComplete="one-time-code"
                autoFocus
                required
                placeholder="XXXXX-XXXXX"
                value={recoveryCode}
                onChange={(event) => setRecoveryCode(event.target.value)}
                className="input h-12 text-center font-mono tracking-[0.2em] uppercase"
              />
            </div>
          ) : (
            <div>
              <label htmlFor="code" className="sr-only">
                Authentication code
              </label>
              <input
                id="code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                required
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                className="input h-12 text-center font-mono text-lg tracking-[0.4em]"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || (useRecoveryCode ? recoveryCode.trim().length < 6 : code.length !== 6)}
            className="inline-flex h-12 w-full items-center justify-center rounded-lg bg-navy-800 px-4 text-sm font-semibold text-white transition-colors hover:bg-navy-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "Verifying…" : "Verify and sign in"}
          </button>
        </form>

        <div className="mt-4 flex flex-col items-center gap-2 text-sm">
          <button
            type="button"
            onClick={() => {
              setUseRecoveryCode((current) => !current);
              setError(null);
            }}
            className="font-medium text-brand-600 hover:text-brand-700"
          >
            {useRecoveryCode ? "Use an authenticator code instead" : "Use a recovery code"}
          </button>
          <button type="button" onClick={restart} className="text-slate-500 hover:text-slate-700">
            Start over
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-[28px] font-bold tracking-tight text-slate-900">Sign In</h1>
      <p className="mt-1 text-sm text-slate-500">Access the VIP Motors Title Tracker</p>

      {errorBanner}

      <form onSubmit={handleCredentials} className="mt-6 space-y-4" noValidate>
        <div>
          <label htmlFor="email" className="sr-only">
            Email
          </label>
          <div className="relative">
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              required
              placeholder="Email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="input h-12 pl-10"
            />
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              className="pointer-events-none absolute left-3 top-3.5 h-5 w-5 text-slate-400"
              aria-hidden="true"
            >
              <rect x="3" y="5.5" width="18" height="13" rx="2" />
              <path d="m4 7 8 5.5L20 7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </div>

        <div>
          <label htmlFor="password" className="sr-only">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              placeholder="Password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="input h-12 pl-10 pr-11"
            />
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              className="pointer-events-none absolute left-3 top-3.5 h-5 w-5 text-slate-400"
              aria-hidden="true"
            >
              <rect x="4.5" y="10" width="15" height="9.5" rx="2" />
              <path d="M8 10V7.8a4 4 0 0 1 8 0V10" strokeLinecap="round" />
            </svg>
            <button
              type="button"
              onClick={() => setShowPassword((visible) => !visible)}
              className="absolute right-2 top-2 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              <EyeIcon className="h-5 w-5" />
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex h-12 w-full items-center justify-center rounded-lg bg-navy-800 px-4 text-sm font-semibold text-white transition-colors hover:bg-navy-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? "Signing in…" : "Sign In"}
        </button>
      </form>

      <div className="mt-5 text-center">
        <Link href="/forgot-password" className="text-sm font-medium text-brand-600 hover:text-brand-700">
          Forgot your password?
        </Link>
      </div>
    </div>
  );
}
