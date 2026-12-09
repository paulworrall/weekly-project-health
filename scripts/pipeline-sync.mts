/**
 * Fetches the Reporting Hub's pipeline for every shared client and shows it here read-only
 * (decision log, 8 Dec 2026). The daily close does this too; run it by hand to see a change
 * straight away. Needs RH_API_BASE_URL and RH_API_TOKEN. Writes to the live database.
 *
 *   npm run pipeline:sync
 */
import path from "node:path";
import { config } from "dotenv";

config({ path: path.join(process.cwd(), ".env.local"), quiet: true });
const { httpRhPipelineFetcher, syncPipelines } = await import("../src/server/pipeline-sync");
const { allowedClientIds } = await import("../src/lib/integration");
const { prisma } = await import("../src/lib/prisma");

const base = process.env.RH_API_BASE_URL;
const token = process.env.RH_API_TOKEN;
if (!base || !token) {
  console.error("Set RH_API_BASE_URL and RH_API_TOKEN in .env.local.");
  process.exitCode = 1;
} else {
  const allowed = allowedClientIds(process.env.INTEGRATION_CLIENT_IDS);
  const out = await syncPipelines(httpRhPipelineFetcher(base, token), allowed);
  if (!out.length) console.log("No shared clients (INTEGRATION_CLIENT_IDS is empty).");
  for (const o of out) {
    const c = o.counts;
    console.log(
      `  ${o.clientId}: ${o.result}` +
        (c
          ? ` (${c.created} added, ${c.updated} changed, ${c.archived} archived, ${c.restored} restored, ${c.marked} workstream(s) switched)`
          : "") +
        (o.message ? `: ${o.message}` : "")
    );
  }
  if (out.some((o) => o.result === "failed" || o.result === "invalid")) process.exitCode = 1;
}
await prisma.$disconnect();
