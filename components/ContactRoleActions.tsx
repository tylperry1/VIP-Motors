"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function ContactRoleActions({
  contactId,
  roles,
  customerId,
  dealerId,
}: {
  contactId: string | null;
  roles: string[];
  customerId?: string | null;
  dealerId?: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasCustomer = roles.includes("customer");
  const hasDealer = roles.includes("dealer");
  const nextRole = !hasDealer ? "dealer" : !hasCustomer ? "customer" : null;

  if (!contactId || !nextRole) return null;

  async function addRole() {
    if (!contactId || !nextRole) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/contacts/${contactId}/roles`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: nextRole }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        customerId?: string | null;
        dealerId?: string | null;
        error?: string;
      };
      if (!response.ok) {
        setError(data.error ?? "Unable to add the role.");
        return;
      }
      if (nextRole === "customer" && data.customerId) {
        router.push(`/customers/${data.customerId}`);
      } else if (nextRole === "dealer" && data.dealerId) {
        router.push(`/dealers/${data.dealerId}`);
      } else {
        router.refresh();
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" className="btn-secondary" onClick={() => void addRole()} disabled={busy}>
        {busy ? "Adding role…" : nextRole === "dealer" ? "Add Dealer Role" : "Add Customer Role"}
      </button>
      {error ? (
        <span role="alert" className="text-xs font-medium text-red-600">
          {error}
        </span>
      ) : null}
      <span className="text-[11px] text-slate-500">
        Uses this same contact. Existing roles and history stay intact.
        {nextRole === "dealer" && dealerId ? " Dealer profile already linked." : ""}
        {nextRole === "customer" && customerId ? " Customer profile already linked." : ""}
      </span>
    </span>
  );
}
