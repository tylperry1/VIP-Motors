"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CustomerForm } from "./CustomerForm";
import { PencilIcon, PlusIcon, XIcon } from "./Icons";
import type { LocationOption } from "./LocationSelect";
import type { Customer } from "@/lib/customers";

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto overscroll-contain bg-slate-900/50 px-4 py-6">
      <button type="button" aria-label="Close" className="fixed inset-0 cursor-default" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative my-auto max-h-[calc(100dvh-3rem)] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">{title}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            <XIcon className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function CustomerCreateButton({
  locations,
  defaultLocation = "",
  defaultOpen = false,
}: {
  locations: LocationOption[];
  defaultLocation?: string;
  defaultOpen?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);

  return (
    <>
      <button
        type="button"
        className="btn-primary"
        data-default-location={defaultLocation}
        onClick={() => setOpen(true)}
      >
        <PlusIcon className="h-4 w-4" /> Add Customer
      </button>
      {open ? (
        <Modal title="Add Customer" onClose={() => setOpen(false)}>
          <CustomerForm
            mode="create"
            locations={locations}
            defaultDealershipLocation={defaultLocation}
            onSaved={(customer) => {
              setOpen(false);
              router.push(`/customers/${customer.id}`);
              router.refresh();
            }}
            onCancel={() => setOpen(false)}
          />
        </Modal>
      ) : null}
    </>
  );
}

export function CustomerEditButton({
  customer,
  locations,
  label = "Edit Customer",
}: {
  customer: Customer;
  locations: LocationOption[];
  label?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" className="btn-secondary" onClick={() => setOpen(true)}>
        <PencilIcon className="h-4 w-4" /> {label}
      </button>
      {open ? (
        <Modal title="Edit Customer" onClose={() => setOpen(false)}>
          <CustomerForm
            mode="edit"
            customer={customer}
            locations={locations}
            onSaved={() => {
              setOpen(false);
              router.refresh();
            }}
            onCancel={() => setOpen(false)}
          />
        </Modal>
      ) : null}
    </>
  );
}

export function CustomerArchiveButton({ customer }: { customer: Customer }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const archived = Boolean(customer.archived_at);

  async function toggle() {
    const message = archived
      ? `Restore ${customer.name}? The customer will appear in active lists and pickers again.`
      : `Archive ${customer.name}? Linked vehicles, title records, transfers, expenses and documents stay intact. This does not delete anything.`;
    if (!window.confirm(message)) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/customers/${customer.id}/archive`, {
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
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        className={archived ? "btn-secondary" : "btn-secondary text-red-700"}
        onClick={() => void toggle()}
        disabled={busy}
      >
        {busy ? "Saving…" : archived ? "Restore Customer" : "Archive Customer"}
      </button>
      {error ? (
        <span role="alert" className="text-xs font-medium text-red-600">
          {error}
        </span>
      ) : null}
    </span>
  );
}
