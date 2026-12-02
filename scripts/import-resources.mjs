#!/usr/bin/env node
/**
 * Imports the dealership's BMV forms archive into private resource storage.
 *
 * Source of truth is `BMV Forms.zip` at the repository root (committed in
 * main). The zip is only ever read. Each manifest entry is uploaded once and
 * recorded in `resources`; re-running is a no-op.
 *
 *   node scripts/import-resources.mjs            # Vercel Blob (private)
 *   node scripts/import-resources.mjs --local    # .resource-store/ for dev
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { unzipSync } from "fflate";
import pg from "pg";
import { put } from "@vercel/blob";

const PREFIX = "vip-motors/resources";
const LOCAL_DIR = process.env.RESOURCE_LOCAL_DIR ?? path.join(process.cwd(), ".resource-store");
const ZIP_PATH = process.env.RESOURCE_ZIP ?? path.join(process.cwd(), "BMV Forms.zip");
const MANIFEST = path.join(process.cwd(), "db", "seed", "resources.json");

const useLocal = process.argv.includes("--local");
const token = process.env.BLOB_READ_WRITE_TOKEN;

const MIME = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
};

function sanitize(name) {
  const base = name.split(/[\\/]/).pop() ?? "document";
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "");
  return (cleaned || "document").slice(0, 120);
}

function mimeFor(name) {
  const ext = path.extname(name).toLowerCase();
  return MIME[ext] ?? null;
}

/** PDFs carrying an AcroForm dictionary are treated as fillable. */
function isFillable(bytes) {
  const head = Buffer.from(bytes).subarray(0, 5).toString("latin1");
  if (head !== "%PDF-") return false;
  return Buffer.from(bytes).includes("/AcroForm");
}

async function main() {
  if (!existsSync(ZIP_PATH)) {
    console.log(`[resources] ${path.basename(ZIP_PATH)} not present; skipping resource import.`);
    return 0;
  }
  if (!existsSync(MANIFEST)) {
    console.error("[resources] db/seed/resources.json is missing.");
    return 1;
  }
  if (!useLocal && !token) {
    console.error("[resources] BLOB_READ_WRITE_TOKEN is not set. Use --local for development.");
    return 1;
  }

  const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("[resources] DATABASE_URL (or DATABASE_URL_UNPOOLED) is not set.");
    return 1;
  }

  const isLocalDb = /localhost|127\.0\.0\.1/.test(connectionString);
  const client = new pg.Client({
    connectionString,
    ssl: isLocalDb ? undefined : { rejectUnauthorized: false },
  });
  await client.connect();

  let imported = 0;
  let skipped = 0;
  let failed = 0;

  try {
    const archive = unzipSync(new Uint8Array(await readFile(ZIP_PATH)));
    const manifest = JSON.parse(await readFile(MANIFEST, "utf8"));

    const existing = new Set(
      (await client.query("SELECT source_path FROM resources")).rows.map((row) => row.source_path),
    );

    for (const entry of manifest) {
      try {
        if (existing.has(entry.source_path)) {
          skipped += 1;
          console.log(`skip  ${entry.source_path}`);
          continue;
        }

        const bytes = archive[entry.source_path];
        if (!bytes) {
          failed += 1;
          console.error(`fail  ${entry.source_path} (not found in zip)`);
          continue;
        }

        const mime = mimeFor(entry.source_path);
        if (!mime) {
          failed += 1;
          console.error(`fail  ${entry.source_path} (unsupported file type)`);
          continue;
        }

        const buffer = Buffer.from(bytes);
        const digest = createHash("sha256").update(buffer).digest("hex");
        const filename = path.basename(entry.source_path);
        const storagePath = `${PREFIX}/imported/${digest.slice(0, 16)}/${sanitize(filename)}`;

        if (useLocal) {
          const target = path.join(LOCAL_DIR, storagePath);
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, buffer);
        } else {
          await put(storagePath, buffer, {
            access: "private",
            token,
            contentType: mime,
            addRandomSuffix: false,
            allowOverwrite: true,
          });
        }

        await client.query(
          `INSERT INTO resources
             (title, description, original_filename, source_path, storage_path, mime_type, file_size,
              content_sha256, category, state_code, document_type, is_fillable, review_status,
              provenance_note, last_reviewed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now())
           ON CONFLICT (source_path) DO NOTHING`,
          [
            entry.title,
            entry.description ?? null,
            filename,
            entry.source_path,
            storagePath,
            mime,
            buffer.length,
            digest,
            entry.category,
            entry.state_code ?? null,
            entry.document_type,
            isFillable(buffer),
            entry.review_status ?? "needs_review",
            entry.provenance_note ?? null,
          ],
        );

        imported += 1;
        console.log(`ok    ${entry.source_path} -> ${storagePath}`);
      } catch (error) {
        failed += 1;
        console.error(`fail  ${entry.source_path}: ${error instanceof Error ? error.message : error}`);
      }
    }
  } finally {
    await client.end();
  }

  console.log(`\n[resources] imported ${imported}, skipped ${skipped}, failed ${failed}`);
  return failed > 0 ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error("[resources] import failed", error);
    process.exit(1);
  });
