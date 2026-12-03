/** Shared response headers for authenticated document and resource downloads. */

function contentDisposition(filename: string, download: boolean): string {
  const fallback = filename.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename);
  return `${download ? "attachment" : "inline"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export function fileRouteHeaders({
  filename,
  mimeType,
  size,
  download,
}: {
  filename: string;
  mimeType: string;
  size: number;
  download: boolean;
}): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": mimeType,
    "Content-Length": String(size),
    "Content-Disposition": contentDisposition(filename, download),
    "Cache-Control": "private, no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
  };

  // Chrome's built-in PDF viewer cannot render a response carrying CSP
  // `sandbox`; the viewer already sandboxes PDF scripts itself. Other inline
  // types keep the restrictive route policy.
  if (mimeType !== "application/pdf") {
    headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; sandbox";
  }

  return headers;
}
