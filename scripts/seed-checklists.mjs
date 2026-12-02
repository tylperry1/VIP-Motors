#!/usr/bin/env node
/**
 * Seeds the six Title Processing Checklists from db/seed/checklists.json.
 *
 * Idempotent: templates are matched by template_key and items are only inserted
 * when a template has none, so re-running never duplicates work and never
 * overwrites edits staff have made in the app. The last-reviewed date is left
 * empty on purpose: seeding is not a review, so an administrator sets it.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";

const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL (or DATABASE_URL_UNPOOLED) is not set.");
  process.exit(1);
}

const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
const client = new pg.Client({ connectionString, ssl: isLocal ? undefined : { rejectUnauthorized: false } });

const manifest = JSON.parse(
  await readFile(path.join(process.cwd(), "db", "seed", "checklists.json"), "utf8"),
);

let templatesAdded = 0;
let itemsAdded = 0;

await client.connect();
try {
  await client.query("BEGIN");
  for (const [position, entry] of manifest.entries()) {
    const inserted = await client.query(
      `INSERT INTO checklist_templates
         (template_key, title, description, state_code, review_status, source_note, disclaimer, position)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (template_key) DO NOTHING
       RETURNING id`,
      [
        entry.template_key,
        entry.title,
        entry.description ?? null,
        entry.state_code ?? null,
        entry.review_status ?? "needs_review",
        entry.source_note ?? null,
        entry.disclaimer ?? null,
        position,
      ],
    );

    let templateId = inserted.rows[0]?.id;
    if (templateId) {
      templatesAdded += 1;
    } else {
      const existing = await client.query("SELECT id FROM checklist_templates WHERE template_key = $1", [
        entry.template_key,
      ]);
      templateId = existing.rows[0]?.id;
      if (!templateId) throw new Error(`Template ${entry.template_key} could not be resolved.`);
    }

    const count = await client.query("SELECT count(*)::int AS n FROM checklist_items WHERE template_id = $1", [
      templateId,
    ]);
    if (count.rows[0].n > 0) continue;

    for (const [index, item] of (entry.items ?? []).entries()) {
      await client.query(
        `INSERT INTO checklist_items (template_id, position, label, detail, source_note)
         VALUES ($1, $2, $3, $4, $5)`,
        [templateId, index, item.label, item.detail ?? null, item.source_note ?? null],
      );
      itemsAdded += 1;
    }
  }
  await client.query("COMMIT");

  const totals = await client.query(
    `SELECT (SELECT count(*)::int FROM checklist_templates) AS templates,
            (SELECT count(*)::int FROM checklist_items WHERE is_active) AS items`,
  );
  console.log(
    templatesAdded + itemsAdded === 0
      ? "Checklists already seeded — 0 changes."
      : `Seeded ${templatesAdded} template(s) and ${itemsAdded} item(s).`,
  );
  console.log(`Totals: ${totals.rows[0].templates} templates, ${totals.rows[0].items} items.`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
