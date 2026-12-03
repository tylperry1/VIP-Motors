"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { TOTAL_LOSS_STATUSES } from "@/lib/constants";

export function TotalLossStatusSelect({
  caseId,
  status,
}: {
  caseId: string;
  status: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(status);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValue(status);
  }, [status]);

  async function change(next: string) {
    const previous = value;
    setValue(next);
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/total-loss/${caseId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setValue(previous);
        setError(payload.error ?? "Unable to change status.");
        return;
      }
      router.refresh();
    } catch {
      setValue(previous);
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <label htmlFor="total-loss-status" className="sr-only">
        Total-loss status
      </label>
      <select
        id="total-loss-status"
        className="input min-w-[220px] font-semibold"
        value={value}
        onChange={(event) => void change(event.target.value)}
        disabled={saving}
        aria-busy={saving}
      >
        {TOTAL_LOSS_STATUSES.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error ? (
        <p role="alert" className="mt-1 text-xs font-medium text-red-600">
          {error}
        </p>
      ) : null}
    </div>
  );
}
