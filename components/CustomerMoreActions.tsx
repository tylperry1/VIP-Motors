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
    <details className="relative w-full min-[420px]:w-auto" data-customer-more-actions>
      <summary className="btn-secondary w-full cursor-pointer list-none select-none min-[420px]:w-auto">
        More Actions
      </summary>
      <div className="absolute left-0 z-40 mt-1 w-60 max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl sm:left-auto sm:right-0">
        {dealerId ? (
          <Link href={`/dealers/${dealerId}`} className="flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            Open Dealer Profile
          </Link>
        ) : null}
        <Link
          href={`/customers/${customerId}?tab=overview#contact-record`}
          className="flex min-h-[44px] items-center rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Review Contact Roles
        </Link>
        {canEdit ? (
          <button
            type="button"
            className={`flex min-h-[44px] w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-slate-50 ${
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
