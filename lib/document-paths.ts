/** All customer documents live under this prefix inside the private store. */
export const DOCUMENT_PREFIX = "vip-motors/documents";
export const EXPENSE_DOCUMENT_PREFIX = "vip-motors/expenses";
export const SUBMISSION_DOCUMENT_PREFIX = "vip-motors/title-submissions";

export type DocumentOwnerType = "vehicle" | "expense" | "submission";

export function vehicleDocumentPrefix(vehicleId: string): string {
  return `${DOCUMENT_PREFIX}/${vehicleId}/`;
}

export function expenseDocumentPrefix(expenseId: string): string {
  return `${EXPENSE_DOCUMENT_PREFIX}/${expenseId}/`;
}

export function submissionDocumentPrefix(submissionId: string): string {
  return `${SUBMISSION_DOCUMENT_PREFIX}/${submissionId}/`;
}

export function documentPrefix(ownerType: DocumentOwnerType, ownerId: string): string {
  if (ownerType === "expense") return expenseDocumentPrefix(ownerId);
  if (ownerType === "submission") return submissionDocumentPrefix(ownerId);
  return vehicleDocumentPrefix(ownerId);
}

export function isVehicleDocumentPath(vehicleId: string, pathname: string): boolean {
  return pathname.startsWith(vehicleDocumentPrefix(vehicleId)) && !pathname.includes("..");
}

export function isExpenseDocumentPath(expenseId: string, pathname: string): boolean {
  return pathname.startsWith(expenseDocumentPrefix(expenseId)) && !pathname.includes("..");
}

export function isSubmissionDocumentPath(submissionId: string, pathname: string): boolean {
  return pathname.startsWith(submissionDocumentPrefix(submissionId)) && !pathname.includes("..");
}

export function isDocumentPath(ownerType: DocumentOwnerType, ownerId: string, pathname: string): boolean {
  if (ownerType === "expense") return isExpenseDocumentPath(ownerId, pathname);
  if (ownerType === "submission") return isSubmissionDocumentPath(ownerId, pathname);
  return isVehicleDocumentPath(ownerId, pathname);
}

export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "document";
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "");
  return (cleaned || "document").slice(0, 120);
}

export function displayFilename(name: string): string {
  const trimmed = name.split(/[\\/]/).pop() ?? name;
  return trimmed.slice(0, 200) || "document";
}
