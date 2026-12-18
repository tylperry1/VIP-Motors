/** Unified Vehicles & Titles workspace views. Views are filters on one module. */
export type WorkspaceViewKey =
  | "all_vehicles"
  | "all_title_transactions"
  | "title_records"
  | "my_assigned_titles"
  | "new_transactions"
  | "in_progress"
  | "ready_for_bmv"
  | "submitted_to_bmv"
  | "awaiting_returned_title"
  | "rejected_corrections"
  | "awaiting_documents"
  | "completed"
  | "exceptions";

export type WorkspaceView = {
  key: WorkspaceViewKey;
  label: string;
  description: string;
};

export const WORKSPACE_VIEWS: WorkspaceView[] = [
  { key: "all_vehicles", label: "All Vehicles", description: "Every vehicle in your dealership scope." },
  { key: "all_title_transactions", label: "All Title Transactions", description: "Each title transaction with its own identifier. One VIN can have many transactions." },
  { key: "title_records", label: "Title Records", description: "Title records with title status, holder, location and activity counts." },
  { key: "my_assigned_titles", label: "My Assigned Titles", description: "Title work currently assigned to you." },
  { key: "new_transactions", label: "New Transactions", description: "Vehicles added in the last 7 days." },
  { key: "in_progress", label: "In Progress", description: "Titles in active processing." },
  { key: "ready_for_bmv", label: "Ready for BMV", description: "Titles ready to submit to the BMV." },
  { key: "submitted_to_bmv", label: "Submitted to BMV", description: "Titles at the BMV, pending or approved." },
  { key: "awaiting_returned_title", label: "Awaiting Returned Title", description: "Titles the BMV is returning or has approved for return." },
  { key: "rejected_corrections", label: "Rejected / Corrections Needed", description: "BMV rejections and titles that need corrections." },
  { key: "awaiting_documents", label: "Awaiting Documents", description: "Titles waiting on required documents." },
  { key: "completed", label: "Completed", description: "Completed title transactions." },
  { key: "exceptions", label: "Exceptions", description: "Titles with open exceptions." },
];

export const WORKSPACE_VIEW_KEYS = WORKSPACE_VIEWS.map((view) => view.key);

export function resolveWorkspaceView(value: string | undefined): WorkspaceViewKey {
  if (value && (WORKSPACE_VIEW_KEYS as string[]).includes(value)) return value as WorkspaceViewKey;
  return "all_vehicles";
}

export function workspaceViewLabel(key: WorkspaceViewKey): string {
  return WORKSPACE_VIEWS.find((view) => view.key === key)?.label ?? "All Vehicles";
}

/** Maps a workspace view to the existing vehicle filter inputs. */
export function workspaceViewFilters(
  view: WorkspaceViewKey,
  userId: string,
): {
  newTitles?: boolean;
  processingStatus?: string;
  processingGroup?: string;
  assignedEmployeeId?: string;
  bmvRejected?: boolean;
  exception?: string;
} {
  switch (view) {
    case "my_assigned_titles":
      return { assignedEmployeeId: userId };
    case "new_transactions":
      return { newTitles: true };
    case "in_progress":
      return { processingStatus: "in_progress" };
    case "ready_for_bmv":
      return { processingStatus: "ready_for_bmv" };
    case "submitted_to_bmv":
      return { processingGroup: "submitted_to_bmv" };
    case "awaiting_returned_title":
      return { processingGroup: "awaiting_returned_title" };
    case "rejected_corrections":
      return { bmvRejected: true };
    case "awaiting_documents":
      return { processingStatus: "awaiting_documents" };
    case "completed":
      return { processingStatus: "completed" };
    case "exceptions":
      return { exception: "1" };
    default:
      return {};
  }
}
