/**
 * Loads the directory shared with the Reporting Hub (rules in src/lib/integration.ts). Reads
 * only the allowed clients' rows: client name, workstream names and reported flags, and job
 * numbers with their workstream.
 */
import { prisma } from "@/lib/prisma";
import { buildDirectory } from "@/lib/integration";
import type { Directory } from "@/types/integration";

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
