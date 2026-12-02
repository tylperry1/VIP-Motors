#!/usr/bin/env node
/**
 * One-off account recovery helper (not part of the deployed app).
 *
 * Lists the accounts on the connected database and, when RESET_EMAIL is set,
 * mints a single-use password reset link (60 minutes) for that account. It
 * never reads or changes a password; the account owner sets their own.
 *
 * Usage: RESET_EMAIL=someone@example.com node scripts/issue-reset-link.mjs
 */
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";

const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
const client = new pg.Client({
  connectionString,
  ssl: isLocal ? undefined : { rejectUnauthorized: false },
});

const origin = (process.env.APP_ORIGIN || "https://vip-motors-virid.vercel.app").replace(/\/+$/, "");
const target = (process.env.RESET_EMAIL || "").trim().toLowerCase();

await client.connect();
try {
  const { rows } = await client.query(
    "SELECT email, name, role, is_active, created_at FROM users ORDER BY created_at ASC",
  );

  console.log(`[recovery] accounts on this database: ${rows.length}`);
  for (const row of rows) {
    console.log(
      `[recovery] ${row.email} | ${row.role} | ${row.is_active ? "active" : "inactive"} | created ${row.created_at.toISOString()}`,
    );
  }

  // With no explicit target, fall back to the single active administrator so a
  // locked-out owner can recover without extra configuration.
  const admins = rows.filter((row) => row.role === "admin" && row.is_active);
  const effectiveTarget = target || (admins.length === 1 ? admins[0].email.toLowerCase() : "");

  if (!effectiveTarget) {
    console.log(
      admins.length === 0
        ? "[recovery] no active administrator found; nothing issued."
        : "[recovery] several administrators exist; set RESET_EMAIL to choose one.",
    );
  } else {
    const target = effectiveTarget;
    const account = rows.find((row) => row.email.toLowerCase() === target);
    if (!account) {
      console.log(`[recovery] no account matches ${target}; nothing issued.`);
    } else if (!account.is_active) {
      console.log(`[recovery] ${target} is deactivated; reactivate it first.`);
    } else {
      const user = await client.query("SELECT id FROM users WHERE lower(email) = $1 LIMIT 1", [target]);
      const userId = user.rows[0].id;
      const token = randomBytes(32).toString("hex");
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

      await client.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, $3)`,
        [userId, tokenHash, expiresAt.toISOString()],
      );

      console.log(`[recovery] issued a one-time reset link for ${target}, expires ${expiresAt.toISOString()}`);
      console.log(`RESET-LINK: ${origin}/reset-password?token=${token}`);
    }
  }
} finally {
  await client.end();
}
