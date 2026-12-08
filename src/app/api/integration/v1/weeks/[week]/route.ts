/**
 * One client's week for the Reporting Hub, read-only (decision log, 8 Dec 2026):
 * GET /api/integration/v1/weeks/2026-W49?client=<client id>. The same token and allow-list as
 * the directory: "Authorization: Bearer <INTEGRATION_TOKEN>", clients in INTEGRATION_CLIENT_IDS.
 * Each call writes one line to the server log.
 */
import { NextResponse } from "next/server";
import { allowedClientIds, tokenMatches } from "@/lib/integration";
import { loadWeekFeed } from "@/server/integration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const NO_STORE = { "cache-control": "no-store" };

export async function GET(request: Request, ctx: { params: Promise<{ week: string }> }) {
  if (!tokenMatches(request.headers.get("authorization"), process.env.INTEGRATION_TOKEN)) {
    console.warn("[integration] week feed: refused (no or wrong token)");
    return NextResponse.json(
      { ok: false, error: "Unauthorised" },
      { status: 401, headers: NO_STORE }
    );
  }
  const { week } = await ctx.params;
  const clientId = new URL(request.url).searchParams.get("client") ?? "";
  try {
    const r = await loadWeekFeed(
      clientId,
      week,
      allowedClientIds(process.env.INTEGRATION_CLIENT_IDS)
    );
    if (!r.ok) {
      console.log(`[integration] week feed: ${clientId || "(no client)"} ${week}: ${r.status}`);
      return NextResponse.json(
        { ok: false, error: r.error },
        { status: r.status, headers: NO_STORE }
      );
    }
    console.log(
      `[integration] week feed: ${clientId} ${r.feed.week} (${r.feed.state}): ` +
        `${r.feed.projects.length} project(s), ${r.feed.risks.length} risk(s), ${r.feed.issues.length} issue(s)`
    );
    return NextResponse.json(r.feed, { headers: NO_STORE });
  } catch (e) {
    console.error("[integration] week feed failed", e);
    return NextResponse.json(
      { ok: false, error: "Week feed failed" },
      { status: 500, headers: NO_STORE }
    );
  }
}
