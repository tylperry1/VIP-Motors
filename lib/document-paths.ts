/** All documents live under a record-scoped prefix inside the private store. */
export const DOCUMENT_PREFIX = "vip-motors/documents";
export const EXPENSE_DOCUMENT_PREFIX = "vip-motors/expenses";
export const SUBMISSION_DOCUMENT_PREFIX = "vip-motors/title-submissions";
export const TOTAL_LOSS_DOCUMENT_PREFIX = "vip-motors/total-loss";
export const CUSTOMER_DOCUMENT_PREFIX = "vip-motors/customers";
export const DEAL_DOCUMENT_PREFIX = "vip-motors/deals";

export type DocumentOwnerType = "vehicle" | "expense" | "submission" | "total_loss" | "customer" | "deal";

const PREFIXES: Record<DocumentOwnerType, string> = {
  vehicle: DOCUMENT_PREFIX,
  expense: EXPENSE_DOCUMENT_PREFIX,
  submission: SUBMISSION_DOCUMENT_PREFIX,
  total_loss: TOTAL_LOSS_DOCUMENT_PREFIX,
  customer: CUSTOMER_DOCUMENT_PREFIX,
  deal: DEAL_DOCUMENT_PREFIX,
};

export function isDocumentOwnerType(value: unknown): value is DocumentOwnerType {
  return typeof value === "string" && Object.hasOwn(PREFIXES, value);
}

export function vehicleDocumentPrefix(vehicleId: string): string {
  return `${DOCUMENT_PREFIX}/${vehicleId}/`;
}

export function documentPrefix(ownerType: DocumentOwnerType, ownerId: string): string {
  return `${PREFIXES[ownerType]}/${ownerId}/`;
}

export function isDocumentPath(ownerType: DocumentOwnerType, ownerId: string, pathname: string): boolean {
  return pathname.startsWith(documentPrefix(ownerType, ownerId)) && !pathname.includes("..");
}

export function isVehicleDocumentPath(vehicleId: string, pathname: string): boolean {
  return isDocumentPath("vehicle", vehicleId, pathname);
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
