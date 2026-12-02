import type { ResourceRecord, ResourceVersion } from "./types";

type ListPayload = { resources?: ResourceRecord[] } | ResourceRecord[];
type DetailPayload = { resource?: ResourceRecord; versions?: ResourceVersion[] } | ResourceRecord;

export async function fetchResources(params: URLSearchParams): Promise<ResourceRecord[]> {
  const query = params.toString();
  const response = await fetch(`/api/resources${query ? `?${query}` : ""}`, {
    cache: "no-store",
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new Error(response.status === 401 ? "Your session has expired. Sign in again." : "Could not load resources.");
  }
  const payload = (await response.json()) as ListPayload;
  return Array.isArray(payload) ? payload : payload.resources ?? [];
}

export async function fetchResource(id: string): Promise<{ resource: ResourceRecord; versions: ResourceVersion[] }> {
  const response = await fetch(`/api/resources/${id}`, { cache: "no-store", credentials: "same-origin" });
  if (!response.ok) {
    throw new Error(
      response.status === 404 ? "That resource no longer exists." : "Could not load the resource.",
    );
  }
  const payload = (await response.json()) as DetailPayload;
  if ("resource" in payload && payload.resource) {
    return { resource: payload.resource, versions: payload.versions ?? [] };
  }
  return { resource: payload as ResourceRecord, versions: [] };
}

export type ChecklistSummary = {
  id: string;
  template_key: string;
  title: string;
  description: string | null;
  state_code: string | null;
  review_status: "verified" | "needs_review";
  item_count: number;
  completed_count: number;
  last_reviewed_at: string | null;
};

export async function fetchChecklistSummaries(): Promise<ChecklistSummary[]> {
  const response = await fetch("/api/checklists", { cache: "no-store", credentials: "same-origin" });
  if (!response.ok) return [];
  const payload = (await response.json()) as ChecklistSummary[] | { checklists?: ChecklistSummary[] };
  return Array.isArray(payload) ? payload : payload.checklists ?? [];
}
