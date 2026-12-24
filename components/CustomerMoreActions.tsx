"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export function CustomerMoreActions({
  customerId,
  customerName,
  archived,
  dealerId,
  canEdit = true,
}: {
  customerId: string;
  customerName: string;
  archived: boolean;
  dealerId: string | null;
  canEdit?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggleArchive() {
    const message = archived
      ? `Restore ${customerName}? The customer will appear in active lists and pickers again.`
      : `Archive ${customerName}? Linked vehicles, title records, transfers, expenses and documents stay intact. Nothing is deleted.`;
    if (!window.confirm(message)) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/customers/${customerId}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: !archived }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to update the customer.");
        return;
      }
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="relative" data-customer-more-actions>
      <summary className="btn-secondary cursor-pointer list-none select-none">
        More Actions
      </summary>
      <div className="absolute right-0 z-40 mt-1 w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
        {dealerId ? (
          <Link href={`/dealers/${dealerId}`} className="block rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Open Dealer Profile
          </Link>
        ) : null}
        <Link
          href={`/customers/${customerId}?tab=overview#contact-record`}
          className="block rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Review Contact Roles
        </Link>
        {canEdit ? (
          <button
            type="button"
            className={`block w-full rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-slate-50 ${
              archived ? "text-slate-700" : "text-red-700"
            }`}
            onClick={() => void toggleArchive()}
            disabled={busy}
            data-customer-archive-action
          >
            {busy ? "Saving…" : archived ? "Restore Customer" : "Archive Customer"}
          </button>
        ) : null}
        {error ? (
          <p role="alert" className="px-3 py-2 text-xs font-medium text-red-600">
            {error}
          </p>
        ) : null}
      </div>
    </details>
  );
}
