"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function MarkCustomerReviewed({ customerId }: { customerId: string }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function markReviewed() {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/customers/${customerId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markReviewed: true }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setError(payload.error ?? "Unable to clear the review flag.");
        return;
      }
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex shrink-0 flex-col items-start gap-1">
      <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={markReviewed} disabled={saving}>
        {saving ? "Saving…" : "Mark reviewed"}
      </button>
      {error ? <p className="text-xs text-red-700">{error}</p> : null}
    </div>
  );
}
