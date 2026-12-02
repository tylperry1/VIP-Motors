#!/usr/bin/env node
/**
 * Imports the dealership's BMV forms archive into private resource storage.
 *
 * Source of truth is `BMV Forms.zip` at the repository root (committed in
 * main). The zip is only ever read. Each manifest entry is uploaded once and
 * recorded in `resources`; re-running verifies the stored object and re-uploads
 * it when the Blob store no longer has it, so the database never keeps pointing
 * at a file that is gone.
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
import { head, put } from "@vercel/blob";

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
  const magic = Buffer.from(bytes).subarray(0, 5).toString("latin1");
  if (magic !== "%PDF-") return false;
  return Buffer.from(bytes).includes("/AcroForm");
}

function isMissingError(error) {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    message.includes("does not exist") ||
    message.includes("not found") ||
    message.includes("blobnotfound") ||
    message.includes("404")
  );
}

async function putObject(storagePath, buffer, mime) {
  await put(storagePath, buffer, {
    access: "private",
    token,
    contentType: mime,
    addRandomSuffix: false,
    allowOverwrite: true,
  });
}

/**
 * True when the store still holds the object. A transient lookup failure is
 * reported as missing so the caller re-uploads; the upload itself is the test.
 */
async function objectExists(storagePath) {
  try {
    await head(storagePath, { token });
    return true;
  } catch (error) {
    if (!isMissingError(error)) {
      console.log(
        `warn  could not verify ${storagePath}: ${error instanceof Error ? error.message : error}`,
      );
    }
    return false;
  }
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
  let repaired = 0;
  let skipped = 0;
  let failed = 0;

  try {
    const archive = unzipSync(new Uint8Array(await readFile(ZIP_PATH)));
    const manifest = JSON.parse(await readFile(MANIFEST, "utf8"));

    const rows = (
      await client.query("SELECT id, source_path, storage_path FROM resources")
    ).rows;
    const bySource = new Map(rows.map((row) => [row.source_path, row]));

    for (const entry of manifest) {
      try {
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
        const existing = bySource.get(entry.source_path);

        if (useLocal) {
          const target = path.join(LOCAL_DIR, storagePath);
          const present = existsSync(target);
          if (!present) {
            await mkdir(path.dirname(target), { recursive: true });
            await writeFile(target, buffer);
          }
          if (existing) {
            skipped += 1;
            console.log(`skip  ${entry.source_path}`);
          } else {
            await insertResource(client, entry, { filename, storagePath, mime, buffer, digest });
            imported += 1;
            console.log(`ok    ${entry.source_path} -> ${storagePath}`);
          }
          continue;
        }

        if (existing) {
          if (await objectExists(storagePath)) {
            skipped += 1;
            console.log(`skip  ${entry.source_path}`);
            continue;
          }

          // The database row survives but the stored object does not: put the
          // file back and repoint the row at the verified path.
          await putObject(storagePath, buffer, mime);
          await client.query(
            `UPDATE resources
                SET storage_path = $2, mime_type = $3, file_size = $4, content_sha256 = $5,
                    updated_at = now()
              WHERE id = $1`,
            [existing.id, storagePath, mime, buffer.length, digest],
          );
          repaired += 1;
          console.log(`fix   ${entry.source_path} -> ${storagePath} (re-uploaded)`);
          continue;
        }

        await putObject(storagePath, buffer, mime);
        await insertResource(client, entry, { filename, storagePath, mime, buffer, digest });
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

  console.log(
    `\n[resources] imported ${imported}, repaired ${repaired}, skipped ${skipped}, failed ${failed}`,
  );
  return failed > 0 ? 1 : 0;
}

async function insertResource(client, entry, { filename, storagePath, mime, buffer, digest }) {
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
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error("[resources] import failed", error);
    process.exit(1);
  });
