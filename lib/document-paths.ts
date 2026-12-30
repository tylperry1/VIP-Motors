/** Every attachment lives under a record-scoped prefix inside the private store. */
export const ATTACHMENT_PREFIX = "vip-motors/attachments";

export type AttachmentEntityType =
  | "vehicle"
  | "title_record"
  | "title_transaction"
  | "title_submission_batch"
  | "customer_transfer"
  | "expense"
  | "customer"
  | "bmv_requirement"
  | "bmv_library_form"
  | "payment"
  | "dealer"
  | "deal"
  | "contact"
  | "bmv_office"
  | "location"
  | "charge_off";

const ENTITY_TYPES: AttachmentEntityType[] = [
  "vehicle",
  "title_record",
  "title_transaction",
  "title_submission_batch",
  "customer_transfer",
  "expense",
  "customer",
  "bmv_requirement",
  "bmv_library_form",
  "payment",
  "dealer",
  "deal",
  "contact",
  "bmv_office",
  "location",
  "charge_off",
];

export function isAttachmentEntityType(value: unknown): value is AttachmentEntityType {
  return typeof value === "string" && (ENTITY_TYPES as string[]).includes(value);
}

export function attachmentPrefix(entityType: AttachmentEntityType, entityId: string): string {
  return `${ATTACHMENT_PREFIX}/${entityType}/${entityId}/`;
}

export function isAttachmentPath(
  entityType: AttachmentEntityType,
  entityId: string,
  pathname: string,
): boolean {
  return pathname.startsWith(attachmentPrefix(entityType, entityId)) && !pathname.includes("..");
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
