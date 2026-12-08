/**
 * The directory shared with the Reporting Hub, read-only (decision log, 8 Dec 2026). The
 * Reporting Hub sends "Authorization: Bearer <INTEGRATION_TOKEN>"; anything else is refused, and
 * so is every call when INTEGRATION_TOKEN isn't set. Only clients on INTEGRATION_CLIENT_IDS are
 * shared. Each call writes one line to the server log.
 */
import { NextResponse } from "next/server";
import { allowedClientIds, tokenMatches } from "@/lib/integration";
import { loadDirectory } from "@/server/integration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(request: Request) {
  if (!tokenMatches(request.headers.get("authorization"), process.env.INTEGRATION_TOKEN)) {
    console.warn("[integration] directory: refused (no or wrong token)");
    return NextResponse.json(
      { ok: false, error: "Unauthorised" },
      { status: 401, headers: NO_STORE }
    );
  }
  try {
    const directory = await loadDirectory(allowedClientIds(process.env.INTEGRATION_CLIENT_IDS));
    const jobs = directory.clients.reduce((n, c) => n + c.jobs.length, 0);
    console.log(
      `[integration] directory: shared ${directory.clients.length} client(s), ${jobs} job(s)`
    );
    return NextResponse.json(directory, { headers: NO_STORE });
  } catch (e) {
    console.error("[integration] directory failed", e);
    return NextResponse.json(
      { ok: false, error: "Directory failed" },
      { status: 500, headers: NO_STORE }
    );
  }
}
