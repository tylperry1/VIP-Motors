import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function load(file) {
  const source = readFileSync(path.join(projectRoot, file), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
    fileName: file,
  }).outputText;
  const dir = mkdtempSync(path.join(tmpdir(), "vip-file-headers-"));
  writeFileSync(path.join(dir, "module.js"), compiled);
  return { dir, module: createRequire(path.join(dir, "load.cjs"))("./module.js") };
}

async function main() {
  const response = load("lib/file-response.ts");
  const config = load("next.config.ts");
  try {
    const { fileRouteHeaders } = response.module;
    const pdf = fileRouteHeaders({
      filename: "ST-108.pdf",
      mimeType: "application/pdf",
      size: 1234,
      download: false,
    });
    assert.equal(pdf["Content-Type"], "application/pdf");
    assert.match(pdf["Content-Disposition"], /^inline;/);
    assert.equal(
      pdf["Content-Security-Policy"],
      undefined,
      "PDF inline responses must not send a route CSP sandbox",
    );
    assert.equal(pdf["Content-Length"], "1234");

    const pdfDownload = fileRouteHeaders({
      filename: "ST-108.pdf",
      mimeType: "application/pdf",
      size: 1234,
      download: true,
    });
    assert.match(pdfDownload["Content-Disposition"], /^attachment;/);

    const image = fileRouteHeaders({
      filename: "form.png",
      mimeType: "image/png",
      size: 99,
      download: false,
    });
    assert.equal(image["Content-Security-Policy"], "default-src 'none'; img-src 'self'; sandbox");

    const nextConfig = config.module.default;
    const configured = await nextConfig.headers();
    const headers = Object.fromEntries(
      configured
        .find((entry) => entry.source === "/:path*")
        .headers.map((header) => [header.key, header.value]),
    );
    assert.equal(headers["X-Frame-Options"], "SAMEORIGIN");
    assert.match(headers["Content-Security-Policy"], /frame-ancestors 'self'/);
    assert.match(headers["Content-Security-Policy"], /object-src 'none'/);
    assert.doesNotMatch(headers["Content-Security-Policy"], /\bsandbox\b/);

    for (const route of [
      "app/api/documents/[id]/file/route.ts",
      "app/api/resources/[id]/file/route.ts",
    ]) {
      const source = readFileSync(path.join(projectRoot, route), "utf8");
      assert.match(source, /fileRouteHeaders\(/, `${route} must use the shared file headers`);
    }

    console.log("PASS both file routes use the shared header helper");
    console.log("PASS PDF previews omit the route CSP sandbox");
    console.log("PASS non-PDF file responses keep the restrictive CSP");
    console.log("PASS global framing allows same-origin previews and keeps object-src 'none'");
  } finally {
    rmSync(response.dir, { recursive: true, force: true });
    rmSync(config.dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error("FAIL:", error.message);
  process.exit(1);
});
