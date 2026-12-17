import { isAdminRole, canSupervise } from "./roles";

export const BULK_RECORD_TYPES = [
  "vehicle",
  "customer",
  "title_record",
  "title_activity",
  "transfer",
  "dealer",
  "expense",
  "time_entry",
  "attachment",
] as const;

export type BulkRecordType = (typeof BULK_RECORD_TYPES)[number];

export type BulkRecordMeta = {
  label: string;
  pluralLabel: string;
  archiveLabel: string;
  deletedPageDetail: string;
};

export const BULK_RECORD_META: Record<BulkRecordType, BulkRecordMeta> = {
  vehicle: {
    label: "Vehicle",
    pluralLabel: "Vehicles",
    archiveLabel: "Archive vehicles",
    deletedPageDetail: "Archived vehicles. Linked title history, expenses, transfers, attachments and reports are preserved.",
  },
  customer: {
    label: "Customer",
    pluralLabel: "Customers",
    archiveLabel: "Archive customers",
    deletedPageDetail: "Archived customers. Linked vehicles, titles, transfers, expenses and documents are preserved.",
  },
  title_record: {
    label: "Title record",
    pluralLabel: "Title records",
    archiveLabel: "Archive title records",
    deletedPageDetail: "Archived title records and their linked vehicles.",
  },
  title_activity: {
    label: "Title activity",
    pluralLabel: "Title activities",
    archiveLabel: "Archive title activities",
    deletedPageDetail: "Archived title activities. Submitted weekly report snapshots stay unchanged.",
  },
  transfer: {
    label: "Customer title transfer",
    pluralLabel: "Customer title transfers",
    archiveLabel: "Archive transfers",
    deletedPageDetail: "Archived customer title transfers. Linked title activities and attachments are preserved.",
  },
  dealer: {
    label: "Dealer",
    pluralLabel: "Dealers",
    archiveLabel: "Archive dealers",
    deletedPageDetail: "Archived dealers. Unreferenced dealers can be restored.",
  },
  expense: {
    label: "Expense",
    pluralLabel: "Expenses",
    archiveLabel: "Archive expenses",
    deletedPageDetail: "Archived expenses. Receipts and submitted weekly report snapshots are preserved.",
  },
  time_entry: {
    label: "Timesheet entry",
    pluralLabel: "Timesheet entries",
    archiveLabel: "Archive time entries",
    deletedPageDetail: "Archived timesheet entries. Correction and deletion audit history is preserved.",
  },
  attachment: {
    label: "Receipt / document",
    pluralLabel: "Receipts & documents",
    archiveLabel: "Archive files",
    deletedPageDetail: "Archived receipts and documents. Stored files stay in private storage and return when restored.",
  },
};

export function isBulkRecordType(value: unknown): value is BulkRecordType {
  return typeof value === "string" && (BULK_RECORD_TYPES as readonly string[]).includes(value);
}

/**
 * Recoverable archive/soft delete follows existing delete permissions:
 * - customers and attachments: any signed-in user (existing delete paths)
 * - expenses and timesheet entries: managers and administrators (existing supervisor rule)
 * - vehicles, title records/activities, transfers and dealers: managers and administrators
 */
export function canBulkArchive(role: string, type: BulkRecordType): boolean {
  if (type === "customer" || type === "attachment") return true;
  return canSupervise(role);
}

export function canBulkPermanentDelete(role: string): boolean {
  return isAdminRole(role);
}

export function canBulkRestore(role: string): boolean {
  return isAdminRole(role);
}

export type BulkDependency = {
  label: string;
  count: number;
};

export type BulkPreviewItem = {
  id: string;
  label: string;
  detail: string | null;
  relations: BulkDependency[];
  canArchive: boolean;
  archiveBlock: string | null;
  canDelete: boolean;
  deleteBlock: string | null;
  deleted: boolean;
};

export type BulkPreview = {
  recordType: BulkRecordType;
  label: string;
  pluralLabel: string;
  archiveLabel: string;
  count: number;
  canArchive: boolean;
  canArchiveAll: boolean;
  canDelete: boolean;
  canDeleteAll: boolean;
  adminCanDelete: boolean;
  archiveBlockReasons: string[];
  deleteBlockReasons: string[];
  dependencies: BulkDependency[];
  warnings: string[];
  items: BulkPreviewItem[];
};

export type BulkOperationResult = {
  ok: true;
  action: "archive" | "delete" | "restore";
  recordType: BulkRecordType;
  processed: number;
  requested: number;
  ids: string[];
  /** IDs restored indirectly, such as a title record's linked vehicle. */
  affectedIds?: string[];
  message: string;
};

export type DeletedRecordRow = {
  id: string;
  recordType: BulkRecordType;
  label: string;
  detail: string | null;
  deletedAt: string;
  deletedByName: string | null;
};
