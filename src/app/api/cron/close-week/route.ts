/**
 * Week close endpoint for Vercel Cron (brief 06; schedule in vercel.json). Vercel sends
 * "Authorization: Bearer <CRON_SECRET>"; anything else is refused, and so is every call when
 * CRON_SECRET isn't set. Safe to call more than once: weeks already closed are left alone.
 * Before closing, it fetches the Reporting Hub's pipeline for shared clients (decision log,
 * 8 Dec 2026) when RH_API_BASE_URL and RH_API_TOKEN are set, so the snapshots hold the latest;
 * a problem there is logged and never stops the close.
 */
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { closeDueWeeks } from "@/server/close-week";
import { allowedClientIds } from "@/lib/integration";
import { httpRhPipelineFetcher, syncPipelines } from "@/server/pipeline-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorised(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!authorised(request.headers.get("authorization")))
    return NextResponse.json({ ok: false, error: "Unauthorised" }, { status: 401 });
  const base = process.env.RH_API_BASE_URL;
  const token = process.env.RH_API_TOKEN;
  if (base && token) {
    try {
      const out = await syncPipelines(
        httpRhPipelineFetcher(base, token),
        allowedClientIds(process.env.INTEGRATION_CLIENT_IDS)
      );
      for (const o of out)
        console.log(
          `[pipeline-sync] ${o.clientId}: ${o.result}${o.message ? `: ${o.message}` : ""}`
        );
    } catch (e) {
      console.error("[pipeline-sync] failed", e);
    }
  }
  try {
    const result = await closeDueWeeks();
    console.log(`[close-week] closed: ${result.closed.join(", ") || "none"}; open: ${result.open}`);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    console.error("[close-week] failed", e);
    return NextResponse.json({ ok: false, error: "Close failed" }, { status: 500 });
  }
}
