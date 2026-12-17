"use client";

import { useState } from "react";
import { AlertIcon, CheckCircleIcon, DownloadIcon, EyeIcon } from "@/components/Icons";

export type SecurityStatus = {
  enabled: boolean;
  enrolledAt: string | null;
  remainingRecoveryCodes: number;
  required: boolean;
  overdue: boolean;
  graceDeadline: string | null;
  policy: { enforcePlatform: boolean; requiresRole: boolean; gracePeriodDays: number };
};

type Phase = "idle" | "password" | "scan" | "codes" | "regenerate" | "disable";

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function checksumText(codes: string[]): string {
  return [
    "VIP Motors Title Tracker — two-factor recovery codes",
    `Generated ${new Date().toLocaleString()}`,
    "Each code works once. Store them somewhere safe and offline.",
    "",
    ...codes,
  ].join("\n");
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function download() {
    const blob = new Blob([checksumText(codes)], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "vip-motors-recovery-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
      <div className="flex items-start gap-2">
        <AlertIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <div>
          <p className="text-sm font-semibold text-amber-900">Save these recovery codes now</p>
          <p className="mt-1 text-xs text-amber-800">
            They are shown once and cannot be retrieved later. Each code signs you in a single time if you lose access
            to your authenticator app.
          </p>
        </div>
      </div>

      <ul className="mt-4 grid grid-cols-2 gap-2 font-mono text-sm text-slate-800">
        {codes.map((code) => (
          <li key={code} className="rounded-md border border-amber-200 bg-white px-3 py-2 tracking-wider">
            {code}
          </li>
        ))}
      </ul>

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={copy} className="btn-secondary px-3 py-1.5 text-xs">
          {copied ? "Copied" : "Copy codes"}
        </button>
        <button type="button" onClick={download} className="btn-secondary px-3 py-1.5 text-xs">
          <DownloadIcon className="h-3.5 w-3.5" />
          Download .txt
        </button>
      </div>

      <label className="mt-4 flex min-h-[44px] items-start gap-2 text-xs font-medium text-amber-900">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-amber-300 text-brand-600 focus:ring-brand-500"
        />
        I have saved these recovery codes somewhere secure.
      </label>

      <button type="button" onClick={onDone} disabled={!saved} className="btn-primary mt-4 px-4 py-2 text-xs">
        Done
      </button>
    </div>
  );
}

function Field({
  id,
  label,
  type = "text",
  value,
  onChange,
  placeholder,
  mono,
  maxLength,
}: {
  id: string;
  label: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  mono?: boolean;
  maxLength?: number;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        maxLength={maxLength}
        autoComplete={type === "password" ? "current-password" : "one-time-code"}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={`input mt-1.5 ${mono ? "font-mono tracking-[0.2em]" : ""}`}
      />
    </div>
  );
}

export function SecurityPanel({ initial, enforced }: { initial: SecurityStatus; enforced: boolean }) {
  const [status, setStatus] = useState<SecurityStatus>(initial);
  const [phase, setPhase] = useState<Phase>("idle");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState("");
  const [qrSvg, setQrSvg] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  function reset(next: Phase = "idle") {
    setPhase(next);
    setPassword("");
    setCode("");
    setError(null);
    setSecret("");
    setQrSvg("");
    setCodes([]);
    setShowSecret(false);
  }

  async function refreshStatus() {
    const response = await fetch("/api/account/2fa", { cache: "no-store" });
    if (response.ok) setStatus((await response.json()) as SecurityStatus);
  }

  async function post(path: string, body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        qrSvg?: string;
        secret?: string;
        recoveryCodes?: string[];
      };
      if (!response.ok) {
        setError(data.fields?.code ?? data.fields?.password ?? data.error ?? "Something went wrong.");
        return null;
      }
      return data;
    } catch {
      setError("Network error. Please try again.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function beginEnrollment() {
    const data = await post("/api/account/2fa/start", { password });
    if (!data) return;
    setQrSvg(data.qrSvg ?? "");
    setSecret(data.secret ?? "");
    setCode("");
    setPhase("scan");
  }

  async function confirmEnrollment() {
    const data = await post("/api/account/2fa/confirm", { code });
    if (!data) return;
    setCodes(data.recoveryCodes ?? []);
    setPhase("codes");
  }

  async function regenerate() {
    const data = await post("/api/account/2fa/recovery-codes", { password, code });
    if (!data) return;
    setCodes(data.recoveryCodes ?? []);
    setPhase("codes");
    setNotice("New recovery codes generated. Your previous codes no longer work.");
  }

  async function disable() {
    const data = await post("/api/account/2fa/disable", { password, code });
    if (!data) return;
    await refreshStatus();
    reset("idle");
    setNotice("Two-factor authentication has been turned off.");
  }

  const statusPill = status.enabled ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
      <CheckCircleIcon className="h-3.5 w-3.5" />
      Enabled
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">
      Not enabled
    </span>
  );

  return (
    <div className="space-y-6">
      {enforced || (status.required && !status.enabled) ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-900"
        >
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-semibold">Your role requires two-factor authentication.</p>
            <p className="mt-0.5 text-amber-800">
              {status.overdue
                ? "The enrolment grace period has ended. Set up two-factor now to keep using the platform."
                : `Please enrol before ${formatDate(status.graceDeadline)} to keep access.`}
            </p>
          </div>
        </div>
      ) : null}

      {notice ? (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-200">
          {notice}
        </p>
      ) : null}

      <section className="card">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Two-factor authentication</h2>
            <p className="mt-0.5 text-sm text-slate-500">
              A 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy or any
              TOTP app) in addition to your password.
            </p>
          </div>
          {statusPill}
        </div>

        <dl className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-3">
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Enrolled</dt>
            <dd className="mt-1 text-sm text-slate-800">{formatDate(status.enrolledAt)}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Recovery codes left</dt>
            <dd className="mt-1 text-sm text-slate-800">{status.enabled ? status.remainingRecoveryCodes : "—"}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Required for your role</dt>
            <dd className="mt-1 text-sm text-slate-800">{status.required ? "Yes" : "No"}</dd>
          </div>
        </dl>

        {error && phase !== "idle" ? (
          <p role="alert" className="mx-5 mb-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 ring-1 ring-inset ring-rose-200">
            {error}
          </p>
        ) : null}

        {phase === "idle" ? (
          <div className="flex flex-wrap gap-2 border-t border-slate-200 px-5 py-4">
            {!status.enabled ? (
              <button type="button" className="btn-primary px-4 py-2 text-sm" onClick={() => reset("password")}>
                Enable two-factor authentication
              </button>
            ) : (
              <>
                <button type="button" className="btn-secondary px-4 py-2 text-sm" onClick={() => reset("regenerate")}>
                  Regenerate recovery codes
                </button>
                <button
                  type="button"
                  className="btn-secondary px-4 py-2 text-sm"
                  onClick={() => reset("disable")}
                  disabled={status.required}
                  title={status.required ? "Required by platform policy" : undefined}
                >
                  Disable two-factor
                </button>
              </>
            )}
            {status.enabled && status.required ? (
              <p className="w-full text-xs text-slate-500">
                Two-factor is required for your role, so it cannot be turned off until a Master Admin changes the
                policy.
              </p>
            ) : null}
          </div>
        ) : null}

        {phase === "password" ? (
          <div className="space-y-4 border-t border-slate-200 px-5 py-5">
            <p className="text-sm text-slate-600">Confirm your password to start setting up an authenticator app.</p>
            <Field id="enroll-password" label="Password" type="password" value={password} onChange={setPassword} />
            <div className="flex gap-2">
              <button
                type="button"
                className="btn-primary px-4 py-2 text-sm"
                onClick={beginEnrollment}
                disabled={busy || password.length === 0}
              >
                {busy ? "Preparing…" : "Continue"}
              </button>
              <button type="button" className="btn-secondary px-4 py-2 text-sm" onClick={() => reset("idle")}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {phase === "scan" ? (
          <div className="space-y-4 border-t border-slate-200 px-5 py-5">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
              <li>Open your authenticator app and choose &ldquo;Add account&rdquo;.</li>
              <li>Scan the QR code below, or enter the setup key manually.</li>
              <li>Enter the 6-digit code the app shows to finish.</li>
            </ol>
            <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
              <div
                className="h-44 w-44 shrink-0 rounded-lg border border-slate-200 bg-white p-2 [&>svg]:h-full [&>svg]:w-full sm:h-[220px] sm:w-[220px]"
                // SVG is generated server-side from the otpauth URL; no user HTML is injected.
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
              <div className="min-w-0 space-y-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Setup key</p>
                  <div className="mt-1 flex items-center gap-2">
                    <code className="min-w-0 truncate rounded-md bg-slate-100 px-2 py-1 font-mono text-xs text-slate-700">
                      {showSecret ? secret : "•••• •••• •••• •••• •••• •••• ••••"}
                    </code>
                    <button type="button" className="icon-button" onClick={() => setShowSecret((value) => !value)} aria-label="Show setup key">
                      <EyeIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <Field
                  id="enroll-code"
                  label="Verification code"
                  value={code}
                  onChange={(value) => setCode(value.replace(/\D/g, ""))}
                  placeholder="123456"
                  mono
                  maxLength={6}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-primary px-4 py-2 text-sm"
                    onClick={confirmEnrollment}
                    disabled={busy || code.length !== 6}
                  >
                    {busy ? "Verifying…" : "Verify and enable"}
                  </button>
                  <button type="button" className="btn-secondary px-4 py-2 text-sm" onClick={() => reset("idle")}>
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {phase === "codes" ? (
          <div className="border-t border-slate-200 px-5 py-5">
            <RecoveryCodes
              codes={codes}
              onDone={async () => {
                await refreshStatus();
                reset("idle");
              }}
            />
          </div>
        ) : null}

        {phase === "regenerate" || phase === "disable" ? (
          <div className="space-y-4 border-t border-slate-200 px-5 py-5">
            <p className="text-sm text-slate-600">
              {phase === "regenerate"
                ? "Confirm your password and a current authenticator code. Every existing recovery code stops working."
                : "Confirm your password and a current authenticator code to turn two-factor off."}
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field id="confirm-password" label="Password" type="password" value={password} onChange={setPassword} />
              <Field
                id="confirm-code"
                label="Authenticator code"
                value={code}
                onChange={(value) => setCode(value.replace(/\D/g, ""))}
                placeholder="123456"
                mono
                maxLength={6}
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className={phase === "disable" ? "btn-secondary px-4 py-2 text-sm" : "btn-primary px-4 py-2 text-sm"}
                onClick={phase === "disable" ? disable : regenerate}
                disabled={busy || code.length !== 6 || password.length === 0}
              >
                {busy ? "Working…" : phase === "disable" ? "Disable two-factor" : "Generate new codes"}
              </button>
              <button type="button" className="btn-secondary px-4 py-2 text-sm" onClick={() => reset("idle")}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="card">
        <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-900">
          If you lose your authenticator
        </h2>
        <div className="space-y-2 px-5 py-5 text-sm leading-relaxed text-slate-600">
          <p>Use one of your saved recovery codes on the sign-in screen — each code works once.</p>
          <p>
            If you have run out, a Master Admin can reset your enrolment from the security settings. You will then set
            up your authenticator again.
          </p>
        </div>
      </section>
    </div>
  );
}
