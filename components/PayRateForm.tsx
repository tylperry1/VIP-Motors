"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CompensationRate } from "@/lib/earnings";
import { formatDate, formatMoney } from "@/lib/format";

function addDaysIso(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function PayRateForm({
  userId,
  employeeName,
  latestRate,
  today,
}: {
  userId: string;
  employeeName: string;
  latestRate: CompensationRate | null;
  today: string;
}) {
  const router = useRouter();
  const minimumStart = latestRate ? addDaysIso(latestRate.effective_start_date, 1) : "";
  const defaultStart = latestRate
    ? today > minimumStart
      ? today
      : minimumStart
    : today;
  const [hourlyWage, setHourlyWage] = useState(latestRate ? String(latestRate.hourly_wage) : "");
  const [payPerTitle, setPayPerTitle] = useState(latestRate ? String(latestRate.pay_per_title) : "");
  const [effectiveStart, setEffectiveStart] = useState(defaultStart);
  const [active, setActive] = useState(true);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/earnings/rates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          hourly_wage: hourlyWage,
          pay_per_title: payPerTitle,
          effective_start_date: effectiveStart,
          active,
          notes,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        rate?: CompensationRate;
        flaggedReports?: number;
      };
      if (!response.ok || !payload.rate) {
        throw new Error((payload.fields && Object.values(payload.fields)[0]) || payload.error || "Could not save the compensation rate.");
      }
      setNotes("");
      const flagged = payload.flaggedReports ?? 0;
      setSuccess(
        `New rate saved for ${employeeName}, effective ${formatDate(payload.rate.effective_start_date)}. Previous rates were preserved. ${
          flagged > 0
            ? `${flagged} submitted weekly ${flagged === 1 ? "report was" : "reports were"} flagged for review and retain the stored snapshot until corrected and resubmitted.`
            : "Historical earnings were not changed."
        }`,
      );
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not save the compensation rate.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs text-blue-900">
        Saving adds a new effective-dated rate record.{" "}
        {latestRate
          ? `The current rate (effective ${formatDate(latestRate.effective_start_date)}) will be closed on ${formatDate(
              addDaysIso(effectiveStart, -1),
            )} but never overwritten.`
          : "This creates the employee's first compensation rate record."}{" "}
        The new rate applies only to work performed on or after its effective date.
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="rate-hourly-wage" className="label">
            Hourly Wage ($ per hour)
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-500">$</span>
            <input
              id="rate-hourly-wage"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              className="input pl-7 text-base font-semibold"
              placeholder="0.00"
              value={hourlyWage}
              onChange={(event) => setHourlyWage(event.target.value)}
              required
            />
          </div>
        </div>
        <div>
          <label htmlFor="rate-pay-per-title" className="label">
            Pay Per Title ($ per completed title)
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-500">$</span>
            <input
              id="rate-pay-per-title"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              className="input pl-7 text-base font-semibold"
              placeholder="0.00"
              value={payPerTitle}
              onChange={(event) => setPayPerTitle(event.target.value)}
              required
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="rate-effective-start" className="label">
            Effective Date
          </label>
          <input
            id="rate-effective-start"
            type="date"
            className="input"
            value={effectiveStart}
            min={minimumStart || undefined}
            onChange={(event) => setEffectiveStart(event.target.value)}
            required
          />
          {minimumStart ? <p className="mt-1 text-xs text-slate-500">Must be after the current rate start date ({formatDate(latestRate?.effective_start_date)}).</p> : null}
        </div>
        <div className="flex items-end">
          <label className="flex min-h-[44px] w-full cursor-pointer items-center gap-3 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              className="h-5 w-5 rounded border-slate-300"
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
            />
            <span>
              Active
              <span className="block text-xs font-normal text-slate-500">Marks this as the current active rate</span>
            </span>
          </label>
        </div>
      </div>

      <div>
        <label htmlFor="rate-notes" className="label">
          Notes explaining the change
        </label>
        <textarea
          id="rate-notes"
          className="input min-h-[84px]"
          rows={3}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder="For example: Annual review increase effective next pay period"
          required
          maxLength={2000}
        />
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
      {success ? (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">
          {success}
        </p>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={submitting}>
          {submitting ? "Saving rate…" : "Save New Rate"}
        </button>
        {latestRate ? (
          <p className="text-xs text-slate-500">
            Current: {formatMoney(latestRate.hourly_wage)}/hr · {formatMoney(latestRate.pay_per_title)}/title
          </p>
        ) : null}
      </div>
    </form>
  );
}
