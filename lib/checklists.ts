import seedManifest from "@/db/seed/checklists.json";
import { ApiError } from "./api";
import { query } from "./db";

export type ChecklistReviewStatus = "verified" | "needs_review";

export type ChecklistSummary = {
  id: string;
  template_key: string;
  title: string;
  description: string | null;
  state_code: string | null;
  review_status: ChecklistReviewStatus;
  source_note: string | null;
  disclaimer: string | null;
  last_reviewed_at: string | null;
  item_count: number;
  completed_count: number;
};

export type ChecklistItem = {
  id: string;
  position: number;
  label: string;
  detail: string | null;
  source_note: string | null;
  is_required: boolean;
  is_active: boolean;
  is_complete: boolean;
  completed_by_name: string | null;
  completed_at: string | null;
  note: string | null;
};

export type RelatedResource = {
  id: string;
  title: string;
  original_filename: string;
  category: string;
  document_type: string;
  state_code: string | null;
  mime_type: string;
};

export type ChecklistDetail = ChecklistSummary & {
  instructions: string | null;
  notes: string | null;
  items: ChecklistItem[];
  related: RelatedResource[];
};

type TemplateRow = {
  id: string;
  template_key: string;
  title: string;
  description: string | null;
  state_code: string | null;
  review_status: ChecklistReviewStatus;
  instructions: string | null;
  source_note: string | null;
  disclaimer: string | null;
  last_reviewed_at: Date | null;
  item_count: number;
  completed_count: number;
};

type ItemRow = {
  id: string;
  position: number;
  label: string;
  detail: string | null;
  source_note: string | null;
  is_required: boolean;
  is_active: boolean;
  is_complete: boolean | null;
  completed_by_name: string | null;
  completed_at: Date | null;
  note: string | null;
};

/**
 * Which source documents each checklist refers to. The relationships live in
 * the seed manifest so they survive a resource being re-imported or replaced;
 * resources are matched by the path they were imported from.
 */
function seedRelations(): Map<string, string[]> {
  const entries = seedManifest as { template_key: string; related?: string[] }[];
  return new Map(entries.map((entry) => [entry.template_key, entry.related ?? []]));
}

const SUMMARY_COLUMNS = `
  t.id, t.template_key, t.title, t.description, t.state_code, t.review_status,
  t.source_note, t.disclaimer, t.last_reviewed_at,
  (SELECT count(*)::int FROM checklist_items i WHERE i.template_id = t.id AND i.is_active) AS item_count,
  (
    SELECT count(*)::int
    FROM checklist_items i
    JOIN checklist_item_state s ON s.item_id = i.id AND s.is_complete
    WHERE i.template_id = t.id AND i.is_active
  ) AS completed_count
`;

export async function listChecklists(): Promise<ChecklistSummary[]> {
  const rows = await query<TemplateRow>(
    `SELECT ${SUMMARY_COLUMNS}
       FROM checklist_templates t
      WHERE t.is_active
      ORDER BY t.position ASC, t.title ASC`,
  );
  return rows.map((row) => ({ ...row, last_reviewed_at: toIso(row.last_reviewed_at) }));
}

export async function getChecklist(templateKey: string): Promise<ChecklistDetail | null> {
  const templates = await query<TemplateRow>(
    `SELECT ${SUMMARY_COLUMNS}, t.instructions
       FROM checklist_templates t
      WHERE t.template_key = $1
      LIMIT 1`,
    [templateKey],
  );
  const template = templates[0];
  if (!template) return null;

  const [items, state, relatedPaths] = await Promise.all([
    query<ItemRow>(
      `SELECT i.id, i.position, i.label, i.detail, i.source_note, i.is_required, i.is_active,
              s.is_complete, u.name AS completed_by_name, s.completed_at, s.note
         FROM checklist_items i
         LEFT JOIN checklist_item_state s ON s.item_id = i.id
         LEFT JOIN users u ON u.id = s.completed_by
        WHERE i.template_id = $1 AND i.is_active
        ORDER BY i.position ASC, i.created_at ASC`,
      [template.id],
    ),
    query<{ notes: string | null }>(
      "SELECT notes FROM checklist_template_state WHERE template_id = $1 LIMIT 1",
      [template.id],
    ),
    Promise.resolve(seedRelations().get(template.template_key) ?? []),
  ]);

  let related: RelatedResource[] = [];
  if (relatedPaths.length > 0) {
    related = await query<RelatedResource>(
      `SELECT id, title, original_filename, category, document_type, state_code, mime_type
         FROM resources
        WHERE source_path = ANY($1::text[]) AND status = 'active'
        ORDER BY title ASC`,
      [relatedPaths],
    );
  }

  return {
    ...template,
    last_reviewed_at: toIso(template.last_reviewed_at),
    items: items.map((item) => ({
      ...item,
      is_complete: Boolean(item.is_complete),
      completed_at: toIso(item.completed_at),
    })),
    related,
    notes: state[0]?.notes ?? null,
  };
}

/** Confirms an item belongs to the template in the URL before mutating it. */
async function assertItem(templateKey: string, itemId: string): Promise<{ templateId: string }> {
  const rows = await query<{ template_id: string }>(
    `SELECT i.template_id
       FROM checklist_items i
       JOIN checklist_templates t ON t.id = i.template_id
      WHERE i.id = $1 AND t.template_key = $2
      LIMIT 1`,
    [itemId, templateKey],
  );
  if (!rows[0]) throw new ApiError(404, "Checklist item not found.");
  return { templateId: rows[0].template_id };
}

export async function toggleItem(
  templateKey: string,
  itemId: string,
  userId: string,
  isComplete: boolean,
): Promise<ChecklistItem> {
  await assertItem(templateKey, itemId);
  await query(
    `INSERT INTO checklist_item_state (item_id, is_complete, completed_by, completed_at, updated_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (item_id) DO UPDATE
        SET is_complete = EXCLUDED.is_complete,
            completed_by = EXCLUDED.completed_by,
            completed_at = EXCLUDED.completed_at,
            updated_at = now()`,
    [itemId, isComplete, isComplete ? userId : null, isComplete ? new Date() : null],
  );
  const rows = await query<ItemRow>(
    `SELECT i.id, i.position, i.label, i.detail, i.source_note, i.is_required, i.is_active,
            s.is_complete, u.name AS completed_by_name, s.completed_at, s.note
       FROM checklist_items i
       LEFT JOIN checklist_item_state s ON s.item_id = i.id
       LEFT JOIN users u ON u.id = s.completed_by
      WHERE i.id = $1`,
    [itemId],
  );
  const item = rows[0];
  return {
    ...item,
    is_complete: Boolean(item.is_complete),
    completed_at: toIso(item.completed_at),
  };
}

export async function setItemNote(templateKey: string, itemId: string, note: string | null): Promise<ChecklistItem> {
  await assertItem(templateKey, itemId);
  await query(
    `INSERT INTO checklist_item_state (item_id, note, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (item_id) DO UPDATE SET note = EXCLUDED.note, updated_at = now()`,
    [itemId, note],
  );
  const rows = await query<ItemRow>(
    `SELECT i.id, i.position, i.label, i.detail, i.source_note, i.is_required, i.is_active,
            s.is_complete, u.name AS completed_by_name, s.completed_at, s.note
       FROM checklist_items i
       LEFT JOIN checklist_item_state s ON s.item_id = i.id
       LEFT JOIN users u ON u.id = s.completed_by
      WHERE i.id = $1`,
    [itemId],
  );
  const item = rows[0];
  return {
    ...item,
    is_complete: Boolean(item.is_complete),
    completed_at: toIso(item.completed_at),
  };
}

export async function saveNotes(templateKey: string, notes: string | null, userId: string): Promise<void> {
  await query(
    `INSERT INTO checklist_template_state (template_id, notes, updated_by, updated_at)
     SELECT id, $2, $3, now() FROM checklist_templates WHERE template_key = $1
     ON CONFLICT (template_id) DO UPDATE
        SET notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [templateKey, notes, userId],
  );
}

export type TemplatePatch = {
  title?: string;
  description?: string | null;
  instructions?: string | null;
  disclaimer?: string | null;
  review_status?: ChecklistReviewStatus;
  last_reviewed_at?: string | null;
  is_active?: boolean;
};

export async function updateTemplate(templateKey: string, patch: TemplatePatch): Promise<ChecklistSummary | null> {
  const updated = await query<{ id: string }>(
    `UPDATE checklist_templates SET
        title = COALESCE($2, title),
        description = CASE WHEN $3::boolean THEN $4 ELSE description END,
        instructions = CASE WHEN $5::boolean THEN $6 ELSE instructions END,
        disclaimer = CASE WHEN $7::boolean THEN $8 ELSE disclaimer END,
        review_status = COALESCE($9, review_status),
        last_reviewed_at = CASE WHEN $10::boolean THEN $11::timestamptz ELSE last_reviewed_at END,
        is_active = COALESCE($12, is_active)
      WHERE template_key = $1
      RETURNING id`,
    [
      templateKey,
      patch.title ?? null,
      "description" in patch,
      patch.description ?? null,
      "instructions" in patch,
      patch.instructions ?? null,
      "disclaimer" in patch,
      patch.disclaimer ?? null,
      patch.review_status ?? null,
      "last_reviewed_at" in patch,
      patch.last_reviewed_at ?? null,
      patch.is_active ?? null,
    ],
  );
  if (updated.length === 0) return null;

  const rows = await query<TemplateRow>(
    `SELECT ${SUMMARY_COLUMNS} FROM checklist_templates t WHERE t.template_key = $1 LIMIT 1`,
    [templateKey],
  );
  const template = rows[0];
  return template ? { ...template, last_reviewed_at: toIso(template.last_reviewed_at) } : null;
}

export async function createItem(
  templateKey: string,
  input: { label: string; detail?: string | null; source_note?: string | null },
): Promise<ChecklistItem> {
  const rows = await query<ItemRow>(
    `INSERT INTO checklist_items (template_id, position, label, detail, source_note)
     SELECT id, COALESCE((SELECT max(position) + 1 FROM checklist_items i WHERE i.template_id = t.id), 0), $2, $3, $4
       FROM checklist_templates t
      WHERE t.template_key = $1
     RETURNING id, position, label, detail, source_note, is_required, is_active,
               false AS is_complete, NULL::text AS completed_by_name, NULL::timestamptz AS completed_at, NULL::text AS note`,
    [templateKey, input.label, input.detail ?? null, input.source_note ?? null],
  );
  const item = rows[0];
  if (!item) throw new ApiError(404, "Checklist not found.");
  return { ...item, is_complete: false, completed_at: null };
}

export async function updateItem(
  templateKey: string,
  itemId: string,
  patch: { label?: string; detail?: string | null; source_note?: string | null; is_active?: boolean },
): Promise<ChecklistItem> {
  await assertItem(templateKey, itemId);
  await query(
    `UPDATE checklist_items SET
        label = COALESCE($2, label),
        detail = CASE WHEN $3::boolean THEN $4 ELSE detail END,
        source_note = CASE WHEN $5::boolean THEN $6 ELSE source_note END,
        is_active = COALESCE($7, is_active)
      WHERE id = $1`,
    [
      itemId,
      patch.label ?? null,
      "detail" in patch,
      patch.detail ?? null,
      "source_note" in patch,
      patch.source_note ?? null,
      patch.is_active ?? null,
    ],
  );
  const rows = await query<ItemRow>(
    `SELECT i.id, i.position, i.label, i.detail, i.source_note, i.is_required, i.is_active,
            s.is_complete, u.name AS completed_by_name, s.completed_at, s.note
       FROM checklist_items i
       LEFT JOIN checklist_item_state s ON s.item_id = i.id
       LEFT JOIN users u ON u.id = s.completed_by
      WHERE i.id = $1`,
    [itemId],
  );
  return { ...rows[0], is_complete: Boolean(rows[0].is_complete), completed_at: toIso(rows[0].completed_at) };
}

export async function deactivateItem(templateKey: string, itemId: string): Promise<void> {
  await assertItem(templateKey, itemId);
  await query("UPDATE checklist_items SET is_active = false WHERE id = $1", [itemId]);
}

function toIso(value: Date | string | null): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}
