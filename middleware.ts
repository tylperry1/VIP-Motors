import { NextResponse, type NextRequest } from "next/server";
import { allowedOrigins } from "@/lib/app-origin";

const STATE_CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF / origin validation for state-changing API requests.
 * Browsers send Origin (and Sec-Fetch-Site) on cross-site writes. Requests
 * with a foreign Origin, or a cross-site fetch metadata header, are rejected.
 * Same-origin browser requests and non-browser clients (which send neither
 * header) keep working.
 */
function isCrossSiteWrite(request: NextRequest): boolean {
  if (!request.nextUrl.pathname.startsWith("/api/")) return false;
  if (!STATE_CHANGING.has(request.method.toUpperCase())) return false;

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const normalized = new URL(origin).origin;
      return !allowedOrigins(request).includes(normalized);
    } catch {
      return true;
    }
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return true;
  return false;
}

/**
 * While an account is required to enrol in two-factor authentication, the
 * application routes are redirected to Account Security. The cookie carries no
 * privilege — it only triggers a redirect — and is cleared once enrolment
 * completes.
 */
export function middleware(request: NextRequest) {
  if (isCrossSiteWrite(request)) {
    return NextResponse.json(
      { error: "This request was blocked because it came from another site." },
      { status: 403 },
    );
  }

  const flagged = request.cookies.get("vip_mfa_enrollment")?.value === "required";
  if (!flagged) return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (
    pathname.startsWith("/account/security") ||
    pathname.startsWith("/api") ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/.well-known")
  ) {
    return NextResponse.next();
  }

  const url = request.nextUrl.clone();
  url.pathname = "/account/security";
  url.search = "?enforced=1";
  return NextResponse.redirect(url);
}

export const config = {
  // Enforce enrollment on every application page, and run CSRF/origin checks on
  // every API route (the middleware body skips enrollment redirects for /api).
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|login|setup|offline|manifest.webmanifest|sw.js|account/security).*)",
    "/api/:path*",
  ],
};
