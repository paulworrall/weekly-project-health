/**
 * Our own pipeline for one client, read once by the Reporting Hub to copy it before the
 * pipeline switches there (decision log, 8 Dec 2026): GET /api/integration/v1/pipeline?client=<id>.
 * Same token and allow-list as the directory. Each call writes one line to the server log.
 */
import { NextResponse } from "next/server";
import { allowedClientIds, tokenMatches } from "@/lib/integration";
import { loadWphPipeline } from "@/server/integration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(request: Request) {
  if (!tokenMatches(request.headers.get("authorization"), process.env.INTEGRATION_TOKEN)) {
    console.warn("[integration] pipeline: refused (no or wrong token)");
    return NextResponse.json(
      { ok: false, error: "Unauthorised" },
      { status: 401, headers: NO_STORE }
    );
  }
  const clientId = new URL(request.url).searchParams.get("client") ?? "";
  try {
    const pipeline = await loadWphPipeline(
      clientId,
      allowedClientIds(process.env.INTEGRATION_CLIENT_IDS)
    );
    if (!pipeline) {
      console.log(`[integration] pipeline: ${clientId || "(no client)"}: 404`);
      return NextResponse.json(
        { ok: false, error: "No such client." },
        { status: 404, headers: NO_STORE }
      );
    }
    console.log(
      `[integration] pipeline: ${clientId}: ${pipeline.opportunities.length} opportunity(ies)`
    );
    return NextResponse.json(pipeline, { headers: NO_STORE });
  } catch (e) {
    console.error("[integration] pipeline failed", e);
    return NextResponse.json(
      { ok: false, error: "Pipeline failed" },
      { status: 500, headers: NO_STORE }
    );
  }
}
