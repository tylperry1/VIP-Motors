/**
 * Canonical web origin used to build password-reset, invitation and recovery
 * links. Uses APP_URL when configured (recommended in production) or the
 * deployment's Vercel URL. It never trusts x-forwarded-host or
 * x-forwarded-proto headers supplied by the caller.
 */
export function appOrigin(request: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === "http:" || url.protocol === "https:") {
        return url.origin;
      }
    } catch {
      // Fall through to the deployment origin when APP_URL is malformed.
    }
  }
  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) {
    return `https://${vercelUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  }
  return new URL(request.url).origin;
}

/** Origins allowed to send state-changing same-site requests. */
export function allowedOrigins(request: Request): string[] {
  const origins = new Set<string>();
  try {
    origins.add(new URL(request.url).origin);
  } catch {
    // ignore malformed request URL
  }
  const host = request.headers.get("host");
  if (host) {
    const proto = request.headers.get("x-forwarded-proto") === "http" ? "http" : "https";
    origins.add(`${proto}://${host}`);
  }
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    try {
      origins.add(new URL(configured).origin);
    } catch {
      // ignore malformed APP_URL
    }
  }
  return [...origins];
}
