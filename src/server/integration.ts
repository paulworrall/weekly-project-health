/**
 * Loads what is shared with the Reporting Hub (rules in src/lib/integration.ts): the directory
 * (client name, workstream names and reported flags, job numbers with their workstream) and
 * one client's weekly feed. Reads only allow-listed clients.
 */
import { prisma } from "@/lib/prisma";
import { buildDirectory, buildWeekFeed } from "@/lib/integration";
import { buildWeekSnapshots, type LogSnapshot, type ProjectSnapshot } from "@/lib/snapshot";
import { closesAt, compareWeeks, currentWeek, parseWeekKey, weekKey } from "@/lib/week";
import { loadRows } from "./repository";
import { datasetFromRows } from "./rows";
import type { Directory, WeekFeed, WphPipeline } from "@/types/integration";

export async function loadDirectory(allowed: string[], now = new Date()): Promise<Directory> {
  if (allowed.length === 0)
    return buildDirectory({ clients: [], workstreams: [], projects: [] }, [], now);
  const where = { clientId: { in: allowed } };
  const [clients, workstreams, projects] = await Promise.all([
    // Archived clients are read too: buildDirectory drops them, so the rule is tested in one place.
    prisma.client.findMany({
      where: { id: { in: allowed } },
      select: { id: true, name: true, archivedAt: true },
    }),
    prisma.workstream.findMany({
      where,
      select: { id: true, clientId: true, name: true, reported: true },
    }),
    prisma.project.findMany({
      where,
      select: { clientId: true, workstreamId: true, jobNumber: true },
    }),
  ]);
  return buildDirectory({ clients, workstreams, projects }, allowed, now);
}

export type WeekFeedResult =
  { ok: true; feed: WeekFeed } | { ok: false; status: 400 | 404; error: string };

/**
 * One client's week for the Reporting Hub. A closed week reads its frozen snapshots. The open
 * week (or a past week the close job hasn't reached yet) is built from live data with the same
 * rules as the close (`buildWeekSnapshots`), so it shows what would be frozen if the week closed
 * now. A future week, or one before our records start, is not found.
 */
export async function loadWeekFeed(
  clientId: string,
  week: string,
  allowed: string[],
  now = new Date()
): Promise<WeekFeedResult> {
  const ref = parseWeekKey(week);
  if (!ref) return { ok: false, status: 400, error: "Give the week as 2026-W49." };
  // Not on the allow-list, archived or unknown: all look the same from outside.
  const client = allowed.includes(clientId)
    ? await prisma.client.findFirst({
        where: { id: clientId, archivedAt: null },
        select: { id: true, name: true },
      })
    : null;
  if (!client) return { ok: false, status: 404, error: "No such client." };
  const period = await prisma.reportingPeriod.findUnique({
    where: { isoYear_isoWeek: { isoYear: ref.isoYear, isoWeek: ref.isoWeek } },
    select: { id: true, state: true },
  });
  const isCurrent = compareWeeks(ref, currentWeek(now)) === 0;
  const base = { client, week: weekKey(ref), closesAt: closesAt(ref), now };

  if (period?.state === "CLOSED") {
    const [projects, users] = await Promise.all([
      prisma.project.findMany({ where: { clientId }, select: { id: true, jobNumber: true } }),
      prisma.user.findMany({ select: { id: true, name: true } }),
    ]);
    const [snaps, log] = await Promise.all([
      prisma.projectWeekSnapshot.findMany({
        where: { periodId: period.id, projectId: { in: projects.map((p) => p.id) } },
        select: { projectId: true, data: true },
      }),
      prisma.logWeekSnapshot.findUnique({
        where: { periodId_clientId: { periodId: period.id, clientId } },
        select: { data: true },
      }),
    ]);
    return {
      ok: true,
      feed: buildWeekFeed({
        ...base,
        state: "CLOSED",
        projects: snaps.map((s) => ({
          projectId: s.projectId,
          snapshot: s.data as unknown as ProjectSnapshot,
        })),
        log: (log?.data as unknown as LogSnapshot | undefined) ?? null,
        jobNumberOf: new Map(projects.map((p) => [p.id, p.jobNumber])),
        userName: new Map(users.map((u) => [u.id, u.name])),
      }),
    };
  }
  if (!period && !isCurrent) return { ok: false, status: 404, error: "No records for that week." };

  const ds = datasetFromRows(await loadRows(now), now);
  if (compareWeeks(ref, ds.currentWeek) > 0)
    return { ok: false, status: 404, error: "No records for that week." };
  const snaps = buildWeekSnapshots(ds, ref);
  const own = ds.projects.filter((p) => p.clientId === clientId);
  const ownIds = new Set(own.map((p) => p.id));
  return {
    ok: true,
    feed: buildWeekFeed({
      ...base,
      state: "OPEN",
      projects: snaps.projects
        .filter((s) => ownIds.has(s.projectId))
        .map((s) => ({ projectId: s.projectId, snapshot: s.data })),
      log: snaps.logs.find((l) => l.clientId === clientId)?.data ?? null,
      jobNumberOf: new Map(own.map((p) => [p.id, p.jobNumber])),
      userName: new Map(ds.users.map((u) => [u.id, u.name])),
    }),
  };
}

/**
 * Our own live opportunities for one shared client, for the Reporting Hub to copy once before
 * the pipeline switches there (decision log, 8 Dec 2026). Copies shown from the Reporting Hub
 * are left out. Null when the client isn't shared, is archived or doesn't exist.
 */
export async function loadWphPipeline(
  clientId: string,
  allowed: string[],
  now = new Date()
): Promise<WphPipeline | null> {
  if (!allowed.includes(clientId)) return null;
  const client = await prisma.client.findFirst({
    where: { id: clientId, archivedAt: null },
    select: { id: true, name: true },
  });
  if (!client) return null;
  const rows = await prisma.pipelineOpportunity.findMany({
    where: { archivedAt: null, source: "WPH", workstream: { clientId } },
    orderBy: [{ addedOn: "asc" }, { id: "asc" }],
  });
  const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  return {
    version: 1,
    generatedAt: now.toISOString(),
    client,
    opportunities: rows.map((r) => ({
      id: r.id,
      workstreamId: r.workstreamId,
      likelihood: r.likelihood,
      title: r.title,
      possibleStart: iso(r.possibleStart),
      addedOn: iso(r.addedOn)!,
      mapOwner: r.mapOwner,
      clientOwner: r.clientOwner,
      nextSteps: r.nextSteps,
      estimatedValue: r.estimatedValue,
    })),
  };
}
