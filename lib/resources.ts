import { randomUUID } from "node:crypto";
import { query, withTransaction } from "./db";
import { deleteResourceObject } from "./resource-storage";
import type { Vehicle } from "./vehicles";

/** Restrictive allowlist; the server re-validates every upload. */
export const ALLOWED_RESOURCE_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "image/jpeg",
  "image/png",
] as const;

export const MAX_RESOURCE_BYTES = 25 * 1024 * 1024;

export const RESOURCE_CATEGORIES = ["indiana", "ohio", "kentucky", "cvr", "review"] as const;
export type ResourceCategory = (typeof RESOURCE_CATEGORIES)[number];

export const RESOURCE_CATEGORY_LABELS: Record<ResourceCategory, string> = {
  indiana: "Indiana BMV",
  ohio: "Ohio BMV",
  kentucky: "Kentucky Title Forms",
  cvr: "CVR Procedures",
  review: "Additional / Review",
};

export const RESOURCE_DOCUMENT_TYPES = [
  "bmv_form",
  "tax_form",
  "odometer_disclosure",
  "vin_inspection",
  "reassignment",
  "repossession",
  "title_application",
  "affidavit",
  "disclosure",
  "procedure",
  "presentation",
  "cover_sheet",
  "shipping",
  "other",
] as const;
export type ResourceDocumentType = (typeof RESOURCE_DOCUMENT_TYPES)[number];

export const RESOURCE_DOCUMENT_TYPE_LABELS: Record<ResourceDocumentType, string> = {
  bmv_form: "BMV form",
  tax_form: "Tax form",
  odometer_disclosure: "Odometer disclosure",
  vin_inspection: "VIN inspection",
  reassignment: "Reassignment",
  repossession: "Repossession",
  title_application: "Title application",
  affidavit: "Affidavit",
  disclosure: "Disclosure",
  procedure: "Procedure",
  presentation: "Presentation",
  cover_sheet: "Cover sheet",
  shipping: "Shipping instructions",
  other: "Other",
};

export type ResourceReviewStatus = "verified" | "needs_review";
export type ResourceStatus = "active" | "archived";

export type Resource = {
  id: string;
  title: string;
  description: string | null;
  original_filename: string;
  source_path: string;
  storage_path: string | null;
  mime_type: string;
  file_size: number;
  content_sha256: string | null;
  category: ResourceCategory;
  state_code: string | null;
  document_type: ResourceDocumentType;
  is_fillable: boolean;
  status: ResourceStatus;
  review_status: ResourceReviewStatus;
  provenance_note: string | null;
  version: number;
  view_count: number;
  download_count: number;
  last_reviewed_at: string | null;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ResourceVersion = {
  id: string;
  resource_id: string;
  version: number;
  original_filename: string;
  storage_path: string;
  mime_type: string;
  file_size: number;
  replaced_by_name: string | null;
  created_at: string;
};

export type ResourceFilters = {
  q?: string;
  category?: string;
  state?: string;
  documentType?: string;
  fillable?: string;
  status?: string;
};

function normalizeFilters(filters: ResourceFilters) {
  const q = (filters.q ?? "").trim().slice(0, 100);
  const category = RESOURCE_CATEGORIES.includes(filters.category as ResourceCategory)
    ? filters.category
    : "";
  const documentType = RESOURCE_DOCUMENT_TYPES.includes(filters.documentType as ResourceDocumentType)
    ? filters.documentType
    : "";
  const state = (filters.state ?? "").trim().toUpperCase().slice(0, 2);
  const fillable =
    filters.fillable === "fillable" || filters.fillable === "blank" ? filters.fillable : "all";
  const status =
    filters.status === "archived" ? "archived" : filters.status === "all" ? "all" : "active";
  return { q: q ? `%${q}%` : "", category, state, documentType, fillable, status };
}

const LIST_SELECT = `
  SELECT r.*
    FROM resources r
   WHERE ($1 = '' OR r.title ILIKE $1 OR r.original_filename ILIKE $1 OR COALESCE(r.description, '') ILIKE $1)
     AND ($2 = '' OR r.category = $2)
     AND ($3 = '' OR r.state_code = $3)
     AND ($4 = '' OR r.document_type = $4)
     AND ($5 = 'all' OR ($5 = 'fillable' AND r.is_fillable) OR ($5 = 'blank' AND NOT r.is_fillable))
     AND ($6 = 'all' OR r.status = $6)
`;

export async function listResources(filters: ResourceFilters = {}): Promise<Resource[]> {
  const { q, category, state, documentType, fillable, status } = normalizeFilters(filters);
  return query<Resource>(
    `${LIST_SELECT}
     ORDER BY array_position(ARRAY['indiana','ohio','kentucky','cvr','review'], r.category), r.title`,
    [q, category, state, documentType, fillable, status],
  );
}

export async function listRecentResources(limit = 6): Promise<Resource[]> {
  return query<Resource>(
    `SELECT * FROM resources WHERE status = 'active' ORDER BY created_at DESC LIMIT $1`,
    [Math.min(Math.max(limit, 1), 20)],
  );
}

/** Most-used resources: downloads weigh more than views. */
export async function listFrequentResources(limit = 6): Promise<Resource[]> {
  return query<Resource>(
    `SELECT * FROM resources
      WHERE status = 'active' AND (view_count + download_count) > 0
      ORDER BY (download_count * 3 + view_count) DESC, title
      LIMIT $1`,
    [Math.min(Math.max(limit, 1), 20)],
  );
}

export async function getResource(id: string): Promise<Resource | null> {
  const rows = await query<Resource>("SELECT * FROM resources WHERE id = $1 LIMIT 1", [id]);
  return rows[0] ?? null;
}

export async function getResourceVersions(id: string): Promise<ResourceVersion[]> {
  return query<ResourceVersion>(
    `SELECT v.id, v.resource_id, v.version, v.original_filename, v.storage_path, v.mime_type,
            v.file_size, v.created_at, u.name AS replaced_by_name
       FROM resource_versions v
       LEFT JOIN users u ON u.id = v.replaced_by
      WHERE v.resource_id = $1
      ORDER BY v.version DESC`,
    [id],
  );
}

export type ResourceInput = {
  title: string;
  description: string | null;
  original_filename: string;
  source_path?: string;
  storage_path: string | null;
  mime_type: string;
  file_size: number;
  content_sha256?: string | null;
  category: ResourceCategory;
  state_code: string | null;
  document_type: ResourceDocumentType;
  is_fillable: boolean;
  review_status: ResourceReviewStatus;
  provenance_note: string | null;
  last_reviewed_at: string | null;
  uploaded_by: string | null;
};

export async function createResource(input: ResourceInput): Promise<Resource> {
  const rows = await query<Resource>(
    `INSERT INTO resources
       (title, description, original_filename, source_path, storage_path, mime_type, file_size,
        content_sha256, category, state_code, document_type, is_fillable, review_status,
        provenance_note, last_reviewed_at, uploaded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     RETURNING *`,
    [
      input.title,
      input.description,
      input.original_filename,
      input.source_path ?? `upload/${randomUUID()}/${input.original_filename}`,
      input.storage_path,
      input.mime_type,
      input.file_size,
      input.content_sha256 ?? null,
      input.category,
      input.state_code,
      input.document_type,
      input.is_fillable,
      input.review_status,
      input.provenance_note,
      input.last_reviewed_at,
      input.uploaded_by,
    ],
  );
  return rows[0];
}

export type ResourcePatch = Partial<{
  title: string;
  description: string | null;
  category: ResourceCategory;
  state_code: string | null;
  document_type: ResourceDocumentType;
  review_status: ResourceReviewStatus;
  status: ResourceStatus;
  provenance_note: string | null;
  last_reviewed_at: string | null;
}>;

const PATCHABLE: Record<keyof ResourcePatch, string> = {
  title: "title",
  description: "description",
  category: "category",
  state_code: "state_code",
  document_type: "document_type",
  review_status: "review_status",
  status: "status",
  provenance_note: "provenance_note",
  last_reviewed_at: "last_reviewed_at",
};

export async function updateResource(id: string, patch: ResourcePatch): Promise<Resource | null> {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(PATCHABLE) as [keyof ResourcePatch, string][]) {
    if (patch[key] === undefined) continue;
    values.push(patch[key]);
    sets.push(`${column} = $${values.length}`);
  }
  if (sets.length === 0) return getResource(id);
  values.push(id);
  const rows = await query<Resource>(
    `UPDATE resources SET ${sets.join(", ")} WHERE id = $${values.length} RETURNING *`,
    values,
  );
  return rows[0] ?? null;
}

/** Keeps the previous file as a numbered version instead of discarding it. */
export async function replaceResourceFile(
  id: string,
  file: { pathname: string; original_filename: string; mime_type: string; file_size: number },
  userId: string | null,
): Promise<Resource> {
  return withTransaction(async (client) => {
    const current = await client.query<Resource>(
      "SELECT * FROM resources WHERE id = $1 FOR UPDATE",
      [id],
    );
    const existing = current.rows[0];
    if (!existing) throw new Error("Resource not found.");
    if (existing.storage_path) {
      await client.query(
        `INSERT INTO resource_versions
           (resource_id, version, original_filename, storage_path, mime_type, file_size, replaced_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (resource_id, version) DO NOTHING`,
        [
          id,
          existing.version,
          existing.original_filename,
          existing.storage_path,
          existing.mime_type,
          existing.file_size,
          userId,
        ],
      );
    }
    const updated = await client.query<Resource>(
      `UPDATE resources
          SET storage_path = $2, original_filename = $3, mime_type = $4, file_size = $5,
              version = version + 1, last_reviewed_at = now()
        WHERE id = $1
        RETURNING *`,
      [id, file.pathname, file.original_filename, file.mime_type, file.file_size],
    );
    return updated.rows[0];
  });
}

export async function deleteResource(id: string): Promise<boolean> {
  const resources = await query<{ storage_path: string | null }>(
    "SELECT storage_path FROM resources WHERE id = $1",
    [id],
  );
  if (resources.length === 0) return false;
  const versions = await query<{ storage_path: string }>(
    "SELECT storage_path FROM resource_versions WHERE resource_id = $1",
    [id],
  );

  for (const path of [
    ...resources.map((row) => row.storage_path),
    ...versions.map((row) => row.storage_path),
  ]) {
    if (path) await deleteResourceObject(path);
  }

  await query("DELETE FROM resources WHERE id = $1", [id]);
  return true;
}

export async function incrementResourceView(id: string): Promise<void> {
  await query("UPDATE resources SET view_count = view_count + 1 WHERE id = $1", [id]);
}

export async function incrementResourceDownload(id: string): Promise<void> {
  await query("UPDATE resources SET download_count = download_count + 1 WHERE id = $1", [id]);
}

export type PinnedResource = Resource & { pinned_at: string; note: string | null };

export async function pinnedResources(vehicleId: string): Promise<PinnedResource[]> {
  return query<PinnedResource>(
    `SELECT r.*, vr.pinned_at, vr.note
       FROM vehicle_resources vr
       JOIN resources r ON r.id = vr.resource_id
      WHERE vr.vehicle_id = $1
      ORDER BY vr.pinned_at DESC`,
    [vehicleId],
  );
}

export async function pinResource(
  vehicleId: string,
  resourceId: string,
  userId: string | null,
  note: string | null = null,
): Promise<void> {
  await query(
    `INSERT INTO vehicle_resources (vehicle_id, resource_id, pinned_by, note)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (vehicle_id, resource_id)
     DO UPDATE SET note = EXCLUDED.note`,
    [vehicleId, resourceId, userId, note],
  );
}

export async function unpinResource(vehicleId: string, resourceId: string): Promise<void> {
  await query("DELETE FROM vehicle_resources WHERE vehicle_id = $1 AND resource_id = $2", [
    vehicleId,
    resourceId,
  ]);
}

export type ResourceSuggestion = {
  resource: Resource;
  reason: string;
  score: number;
};

const TITLE_STATUS_TYPES: Record<string, ResourceDocumentType[]> = {
  awaiting_title: ["title_application", "reassignment", "repossession", "bmv_form"],
  title_received: ["title_application", "reassignment", "odometer_disclosure"],
  needs_processing: ["disclosure", "tax_form", "odometer_disclosure", "vin_inspection"],
  submitted_bmv: ["cover_sheet", "shipping", "procedure"],
  issue_rejection: ["procedure", "cover_sheet", "affidavit"],
};

/**
 * Advisory suggestions only: these are documents staff usually reach for on a
 * similar vehicle, not legal or title-processing requirements.
 */
export async function suggestResourcesForVehicle(
  vehicle: Pick<Vehicle, "state" | "status" | "title_source" | "sale_status">,
  limit = 6,
): Promise<ResourceSuggestion[]> {
  const candidates = await query<Resource>(
    "SELECT * FROM resources WHERE status = 'active' ORDER BY title",
  );

  const relevantTypes = TITLE_STATUS_TYPES[vehicle.status] ?? [];
  const scored = candidates.map((resource) => {
    let score = 0;
    const reasons: string[] = [];

    if (resource.state_code && resource.state_code === vehicle.state) {
      score += 5;
      reasons.push(`${vehicle.state} paperwork`);
    } else if (!resource.state_code) {
      score += 1;
    }

    if (relevantTypes.includes(resource.document_type)) {
      score += 3;
      reasons.push("matches the current title step");
    }

    if (
      (vehicle.title_source === "auction" || vehicle.title_source === "trade_in") &&
      (resource.document_type === "reassignment" || resource.document_type === "title_application")
    ) {
      score += 1;
      reasons.push("used with dealer-sourced titles");
    }

    if (
      vehicle.sale_status === "sold" &&
      (resource.document_type === "tax_form" || resource.document_type === "disclosure")
    ) {
      score += 1;
      reasons.push("needed for a sold vehicle");
    }

    if (resource.review_status === "needs_review") score -= 1;

    return {
      resource,
      score,
      reason: reasons.length > 0 ? reasons.join(" · ") : "General reference",
    };
  });

  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.resource.title.localeCompare(b.resource.title))
    .slice(0, limit);
}
