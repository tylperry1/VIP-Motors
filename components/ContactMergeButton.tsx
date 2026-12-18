"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function ContactMergeButton({
  targetId,
  sourceId,
  targetName,
  sourceName,
}: {
  targetId: string;
  sourceId: string;
  targetName: string;
  sourceName: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function merge() {
    const reason = window.prompt(
      `Merge "${sourceName}" into "${targetName}"? All vehicles, titles, transactions, transfers, documents, notes and history move to the surviving contact.\n\nOptional review note:`,
      "",
    );
    if (reason === null) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/contacts/${targetId}/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_contact_id: sourceId, reason }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Unable to merge the contacts.");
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
    <span className="flex w-full flex-col items-start gap-1">
      <button type="button" className="btn-secondary btn-sm btn-wrap w-full" onClick={() => void merge()} disabled={busy}>
        {busy ? "Merging…" : `Keep ${targetName}, merge ${sourceName}`}
      </button>
      {error ? (
        <span role="alert" className="text-xs font-medium text-red-600">
          {error}
        </span>
      ) : null}
    </span>
  );
}
