export type VehicleWorkspaceTabKey =
  | "overview"
  | "title-transactions"
  | "documents"
  | "activity"
  | "expenses"
  | "customer-transfers";

export const VEHICLE_WORKSPACE_TABS: Array<{ key: VehicleWorkspaceTabKey; label: string }> = [
  { key: "overview", label: "Overview" },
  { key: "title-transactions", label: "Title Transactions" },
  { key: "documents", label: "Documents" },
  { key: "activity", label: "Activity" },
  { key: "expenses", label: "Expenses" },
  { key: "customer-transfers", label: "Customer Transfers" },
];

export function normalizeVehicleWorkspaceTab(value: string | null | undefined): VehicleWorkspaceTabKey {
  if (!value) return "overview";
  if (value === "movement" || value === "bmv" || value === "earnings") return "title-transactions";
  if (VEHICLE_WORKSPACE_TABS.some((tab) => tab.key === value)) return value as VehicleWorkspaceTabKey;
  return "overview";
}

export function tabFromHash(hash: string): VehicleWorkspaceTabKey | null {
  const value = hash.replace(/^#/, "");
  if (!value) return null;
  if (
    [
      "title-operations",
      "title-management",
      "title-history",
      "title-tab-overview",
      "title-tab-documents",
      "title-tab-movement",
      "title-tab-bmv",
      "title-tab-earnings",
      "title-activity-timeline",
    ].includes(value) ||
    value.startsWith("tx-")
  ) {
    return "title-transactions";
  }
  if (value === "bmv-documents" || value === "documents") return "documents";
  if (value === "expenses") return "expenses";
  if (value === "customer-title-deadline" || value === "customer-transfers" || value === "transfers") return "customer-transfers";
  if (value === "vehicle-information") return "overview";
  return null;
}
