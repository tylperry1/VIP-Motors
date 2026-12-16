#!/usr/bin/env node
/**
 * Creates a PostgreSQL backup before migrations.
 * Usage: npm run db:backup
 * Needs pg_dump on PATH and DATABASE_URL_UNPOOLED (or DATABASE_URL).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";

const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL (or DATABASE_URL_UNPOOLED) is not set.");
  process.exit(1);
}

const dir = path.join(process.cwd(), "backups");
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const file = path.join(dir, `vip-motors-${stamp}.dump`);

const result = spawnSync(
  "pg_dump",
  [connectionString, "--format=custom", "--no-owner", "--file", file],
  { stdio: "inherit" },
);

if (result.error) {
  console.error("Could not run pg_dump:", result.error.message);
  console.error("Install the PostgreSQL client tools, or use Neon point-in-time restore, then retry.");
  process.exit(1);
}
if (result.status !== 0) {
  console.error("pg_dump failed with exit code", result.status);
  process.exit(result.status ?? 1);
}
console.log(`Backup written to ${file}`);
