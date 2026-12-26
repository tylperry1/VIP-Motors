"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function OriginalTitleReceiptConfirm({
  vehicleId,
  attachmentId,
  label = "Confirm physical receipt",
  className = "btn-primary btn-sm",
}: {
  vehicleId: string;
  attachmentId: string;
  label?: string;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [receiptDate, setReceiptDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/vehicles/${vehicleId}/original-title/receipt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attachmentId, receiptDate: receiptDate || undefined }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error || "Unable to confirm physical receipt.");
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className={className} onClick={() => setOpen(true)} data-confirm-original-title-receipt>
        {label}
      </button>
    );
  }

  return (
    <form onSubmit={confirm} className="w-full rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-xs" data-original-title-receipt-form>
      <p className="font-semibold text-emerald-950">Confirm physical original title receipt</p>
      <p className="mt-1 text-emerald-900/80">
        Confirm the physical original paper title is in custody. Uploading a scan does not verify the physical title location or custodian.
      </p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor={`receipt-date-${attachmentId}`} className="label">Physical receipt date</label>
          <input
            id={`receipt-date-${attachmentId}`}
            type="date"
            className="input py-1.5"
            value={receiptDate}
            onChange={(event) => setReceiptDate(event.target.value)}
            disabled={busy}
            data-original-title-receipt-date
          />
        </div>
        <button type="submit" className="btn-primary btn-sm" disabled={busy} data-confirm-original-title-receipt-submit>
          {busy ? "Confirming…" : "Confirm physical receipt"}
        </button>
        <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {error ? <p role="alert" className="mt-2 font-medium text-red-700">{error}</p> : null}
    </form>
  );
}
