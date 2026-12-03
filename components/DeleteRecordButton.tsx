"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { TrashIcon } from "./Icons";

type Props = {
  endpoint: string;
  label: string;
  title: string;
  description: string;
  confirmLabel?: string;
  redirectTo: string;
  className?: string;
};

export function DeleteRecordButton({
  endpoint,
  label,
  title,
  description,
  confirmLabel = "Delete",
  redirectTo,
  className = "btn-secondary",
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function cancel() {
    if (busy) return;
    setOpen(false);
    setError(null);
  }

  async function confirmDelete() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(endpoint, { method: "DELETE" });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setError(payload.error ?? "Unable to delete the record.");
        return;
      }
      setOpen(false);
      router.push(redirectTo);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} disabled={busy}>
        <TrashIcon className="h-4 w-4" />
        {label}
      </button>
      <ConfirmDialog
        open={open}
        title={title}
        description={description}
        confirmLabel={confirmLabel}
        error={error}
        busy={busy}
        onCancel={cancel}
        onConfirm={confirmDelete}
      />
    </>
  );
}
