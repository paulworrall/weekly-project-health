/**
 * Quick sign-in check (brief 03): visitors with no session cookie are sent to /login before any
 * page work. Not the lock: every page and Server Action checks the session and permissions itself
 * (CLAUDE.md §5 rule 2).
 */
import { NextResponse, type NextRequest } from "next/server";
import { hasSessionCookie } from "@/lib/session-cookie";

// /api/cron (brief 06) and /api/integration (the Reporting Hub, 8 Dec 2026) check their own
// secrets, so they aren't sent to the sign-in page.
const PUBLIC = ["/login", "/api/auth", "/api/cron", "/api/integration"];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`)))
    return NextResponse.next();
  if (hasSessionCookie(request.cookies.getAll().map((c) => c.name))) return NextResponse.next();
  return NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  matcher: ["/((?!_next/|fonts/|brand/|favicon.ico).*)"],
};
