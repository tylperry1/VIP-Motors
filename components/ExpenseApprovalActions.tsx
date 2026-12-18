"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "./Icons";

export function ExpenseApprovalActions({
  expenseId,
  status,
}: {
  expenseId: string;
  status: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showReject, setShowReject] = useState(false);
  const [reason, setReason] = useState("");

  const canReview = ["submitted", "pending_approval"].includes(status);
  if (!canReview) return null;

  async function run(action: "mark_pending" | "approve" | "reject") {
    if (action === "reject" && !reason.trim()) {
      setError("Enter a rejection reason.");
      return;
    }
    setBusy(action);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/expenses/${expenseId}/workflow`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason: action === "reject" ? reason : undefined }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; status?: string };
      if (!response.ok) {
        setError(data.error ?? "Could not update this expense.");
        return;
      }
      setNotice(
        action === "approve"
          ? "Expense approved."
          : action === "reject"
            ? "Expense rejected."
            : "Expense marked pending approval.",
      );
      setShowReject(false);
      setReason("");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card p-4 sm:p-5" aria-label="Expense approval actions">
      <h2 className="text-base font-semibold text-slate-900">Review this expense</h2>
      <p className="mt-1 text-xs text-slate-500">
        Review the receipts, then approve, reject with a reason, or mark this submission as pending approval.
      </p>
      {error ? (
        <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <CheckCircleIcon className="h-4 w-4" /> {notice}
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => void run("approve")}>
          {busy === "approve" ? "Approving…" : "Approve Expense"}
        </button>
        <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => void run("mark_pending")}>
          {busy === "mark_pending" ? "Saving…" : "Mark Pending Approval"}
        </button>
        <button
          type="button"
          className="btn-danger"
          disabled={Boolean(busy)}
          onClick={() => setShowReject((value) => !value)}
        >
          Reject Expense
        </button>
      </div>
      {showReject ? (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50/50 p-3">
          <label htmlFor="rejection-reason" className="label">
            Rejection reason
          </label>
          <textarea
            id="rejection-reason"
            className="input min-h-[70px]"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Explain why this expense is being rejected"
          />
          <button
            type="button"
            className="btn-danger mt-2"
            disabled={Boolean(busy)}
            onClick={() => void run("reject")}
          >
            {busy === "reject" ? "Rejecting…" : "Confirm Rejection"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
