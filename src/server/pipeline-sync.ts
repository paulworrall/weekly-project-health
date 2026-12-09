/**
 * Fetches the Reporting Hub's pipeline for each shared client and shows it here read-only
 * (decision log, 8 Dec 2026; rules in src/lib/pipeline-sync.ts). Runs before the daily close
 * (so the Friday snapshots hold the latest pipeline) and by hand with `npm run pipeline:sync`.
 * Needs RH_API_BASE_URL and RH_API_TOKEN; only clients on INTEGRATION_CLIENT_IDS are asked for.
 * Each client is saved in one transaction, audited as the System; a problem with one client is
 * reported and never stops the others.
 */
import { prisma } from "@/lib/prisma";
import { archiveRow, createRow, restoreRow, updateRows, type AuditRow } from "@/lib/audit";
import { writeAudit } from "@/lib/audit-db";
import { planIsEmpty, planPipelineSync, type StoredOpportunity } from "@/lib/pipeline-sync";
import { rhPipelineSchema, type RhPipeline } from "@/types/integration";

export type FetchRhPipeline = (
  wphClientId: string
) => Promise<{ found: true; json: unknown } | { found: false }>;

/**
 * A one-line reason for a failure. Database errors start with a blank line and the code that
 * called them; their last line says what went wrong.
 */
export function problem(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return (lines[lines.length - 1] ?? "Unknown error").slice(0, 300);
}

export function httpRhPipelineFetcher(baseUrl: string, token: string): FetchRhPipeline {
  const base = baseUrl.replace(/\/+$/, "");
  return async (wphClientId) => {
    const res = await fetch(`${base}/pipeline?wphClient=${encodeURIComponent(wphClientId)}`, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (res.status === 404) return { found: false };
    if (!res.ok) throw new Error(`The Reporting Hub answered ${res.status} for the pipeline.`);
    return { found: true, json: await res.json() };
  };
}

export interface PipelineSyncOutcome {
  clientId: string;
  result:
    "saved" | "switched-back" | "unchanged" | "not-switched" | "not-linked" | "invalid" | "failed";
  message?: string;
  counts?: {
    created: number;
    updated: number;
    archived: number;
    restored: number;
    marked: number;
  };
}

const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`) : null);
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export async function syncClientPipeline(
  fetchRh: FetchRhPipeline,
  clientId: string,
  now: Date = new Date()
): Promise<PipelineSyncOutcome> {
  const out = (
    result: PipelineSyncOutcome["result"],
    extra: Partial<PipelineSyncOutcome> = {}
  ) => ({
    clientId,
    result,
    ...extra,
  });
  let json: unknown = null;
  try {
    const r = await fetchRh(clientId);
    if (r.found) json = r.json;
  } catch (e) {
    return out("failed", { message: problem(e) });
  }
  // null: the Reporting Hub doesn't link this client (any more), so it switches back.
  let rh: RhPipeline | null = null;
  if (json !== null) {
    const parsed = rhPipelineSchema.safeParse(json);
    if (!parsed.success)
      return out("invalid", {
        message: `Not in the agreed shape: ${parsed.error.issues[0]?.message}`,
      });
    if (parsed.data.wphClientId !== clientId)
      return out("invalid", { message: "The pipeline is for a different client." });
    rh = parsed.data;
  }

  const toStored = (
    r: { possibleStart: Date | null; addedOn: Date } & Omit<
      StoredOpportunity,
      "possibleStart" | "addedOn"
    >
  ) => ({
    ...r,
    possibleStart: iso(r.possibleStart),
    addedOn: iso(r.addedOn)!,
  });
  const [workstreams, rows, archivedBySync] = await Promise.all([
    prisma.workstream.findMany({
      where: { clientId },
      select: { id: true, pipelineFromReportingHub: true },
    }),
    prisma.pipelineOpportunity.findMany({
      where: { archivedAt: null, workstream: { clientId } },
    }),
    // Archived by the System (no person): only the switch does that.
    prisma.pipelineOpportunity.findMany({
      where: {
        source: "WPH",
        archivedAt: { not: null },
        archivedById: null,
        workstream: { clientId, pipelineFromReportingHub: true },
      },
    }),
  ]);
  const stored: StoredOpportunity[] = rows.map(toStored);
  const plan = planPipelineSync({
    rh,
    workstreams,
    opportunities: stored,
    archivedBySync: archivedBySync.map(toStored),
  });
  if (planIsEmpty(plan))
    return out(!rh ? "not-linked" : !rh.switchedOver ? "not-switched" : "unchanged");

  try {
    await prisma.$transaction(
      async (tx) => {
        const audit: AuditRow[] = [];
        for (const id of plan.markOn)
          await tx.workstream.update({ where: { id }, data: { pipelineFromReportingHub: true } });
        for (const id of plan.markOff)
          await tx.workstream.update({ where: { id }, data: { pipelineFromReportingHub: false } });
        for (const id of [...plan.markOn, ...plan.markOff])
          audit.push(
            ...updateRows(
              "Workstream",
              id,
              { pipelineFromReportingHub: !plan.markOn.includes(id) },
              { pipelineFromReportingHub: plan.markOn.includes(id) }
            )
          );
        for (const c of plan.create) {
          const row = await tx.pipelineOpportunity.create({
            data: {
              ...c,
              source: "REPORTING_HUB",
              possibleStart: day(c.possibleStart),
              addedOn: day(c.addedOn)!,
            },
          });
          audit.push(
            createRow("PipelineOpportunity", row.id, `${c.title} (from the Reporting Hub)`)
          );
        }
        for (const u of plan.update) {
          const before = stored.find((s) => s.id === u.id)!;
          await tx.pipelineOpportunity.update({
            where: { id: u.id },
            data: {
              ...u.fields,
              possibleStart: day(u.fields.possibleStart),
              addedOn: day(u.fields.addedOn)!,
            },
          });
          audit.push(...updateRows("PipelineOpportunity", u.id, { ...before }, { ...u.fields }));
        }
        for (const o of plan.restoreOriginals) {
          await tx.pipelineOpportunity.update({
            where: { id: o.id },
            data: { archivedAt: null, archivedById: null },
          });
          audit.push(
            restoreRow("PipelineOpportunity", o.id, `${o.title} (back from the Reporting Hub)`)
          );
        }
        for (const o of [...plan.archiveCopies, ...plan.archiveOriginals]) {
          await tx.pipelineOpportunity.update({
            where: { id: o.id },
            data: { archivedAt: now, archivedById: null },
          });
          audit.push(
            archiveRow(
              "PipelineOpportunity",
              o.id,
              o.source === "WPH" ? `${o.title} (now kept in the Reporting Hub)` : o.title
            )
          );
        }
        await writeAudit(tx, null, audit, now);
      },
      { timeout: 60_000, maxWait: 10_000 }
    );
  } catch (e) {
    return out("failed", { message: problem(e) });
  }
  return out(plan.switchedOver ? "saved" : "switched-back", {
    counts: {
      created: plan.create.length,
      updated: plan.update.length,
      archived: plan.archiveCopies.length + plan.archiveOriginals.length,
      restored: plan.restoreOriginals.length,
      marked: plan.markOn.length + plan.markOff.length,
    },
  });
}

/** Every shared client. */
export async function syncPipelines(
  fetchRh: FetchRhPipeline,
  allowed: string[],
  now: Date = new Date()
): Promise<PipelineSyncOutcome[]> {
  const clients = await prisma.client.findMany({
    where: { id: { in: allowed }, archivedAt: null },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  const out: PipelineSyncOutcome[] = [];
  for (const c of clients) out.push(await syncClientPipeline(fetchRh, c.id, now));
  return out;
}
