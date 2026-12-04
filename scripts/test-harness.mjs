import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const { types } = require("pg");

// Match lib/db.ts so DATE columns are plain YYYY-MM-DD values.
types.setTypeParser(1082, (value) => value);

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const libRoot = path.join(projectRoot, "lib");

/** Refuse to run a test against anything but a local development database. */
export function localConnectionString() {
  const value = process.env.DATABASE_URL;
  if (!value) {
    throw new Error("DATABASE_URL is required and must point to a local development database.");
  }
  const host = new URL(value).hostname;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) {
    throw new Error(`Refusing to run this integration test against non-local host ${host}.`);
  }
  return value;
}

/**
 * Transpile every module in lib into a temporary directory. db.ts and api.ts
 * are replaced with stubs, so the compiled lib uses the client owned by the
 * test (global.__testClient) instead of a pool or a Next response.
 */
export function loadLibModules(prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  for (const entry of readdirSync(libRoot, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
    const full = path.join(entry.parentPath ?? entry.path, entry.name);
    const relative = path.relative(libRoot, full);
    const target = path.join(dir, relative.replace(/\.ts$/, ".js"));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(
      target,
      ts.transpileModule(readFileSync(full, "utf8"), {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          esModuleInterop: true,
        },
        fileName: relative,
      }).outputText,
    );
  }

  writeFileSync(
    path.join(dir, "db.js"),
    [
      "exports.query = (text, params) => global.__testClient.query(text, params).then((r) => r.rows);",
      "exports.withTransaction = (fn) => fn(global.__testClient);",
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(dir, "api.js"),
    [
      "class ApiError extends Error {",
      "  constructor(status, message, fields) {",
      "    super(message);",
      "    this.status = status;",
      "    this.fields = fields;",
      "  }",
      "}",
      "exports.ApiError = ApiError;",
      "",
    ].join("\n"),
  );

  const load = createRequire(path.join(dir, "load.cjs"));
  return { dir, load: (name) => load(`./${name}.js`) };
}
