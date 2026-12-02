import { NextResponse, type NextRequest } from "next/server";

/**
 * While an account is required to enrol in two-factor authentication, the
 * application routes are redirected to Account Security. The cookie carries no
 * privilege — it only triggers a redirect — and is cleared once enrolment
 * completes.
 */
export function middleware(request: NextRequest) {
  const flagged = request.cookies.get("vip_mfa_enrollment")?.value === "required";
  if (!flagged) return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/account/security")) return NextResponse.next();

  const url = request.nextUrl.clone();
  url.pathname = "/account/security";
  url.search = "?enforced=1";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/vehicles/:path*",
    "/titles-out/:path*",
    "/expenses/:path*",
    "/import/:path*",
    "/resources/:path*",
    "/checklists/:path*",
    "/users/:path*",
    "/admin/:path*",
  ],
};
