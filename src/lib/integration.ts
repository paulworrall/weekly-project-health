/**
 * Sharing the directory with the Reporting Hub (decision log, 8 Dec 2026). Pure, so the rules
 * are tested without a database or a request:
 * - Only clients on the allow-list (`INTEGRATION_CLIENT_IDS`, comma-separated client ids) are
 *   shared, and never an archived one. An empty or missing list shares nothing: a real client is
 *   added only after the data governance review.
 * - The caller proves itself with `Authorization: Bearer <INTEGRATION_TOKEN>`, compared in
 *   constant time. With no token set, every call is refused.
 */
import { timingSafeEqual } from "node:crypto";
import type { Directory } from "@/types/integration";

/** Client ids from the allow-list setting; blanks and repeats dropped. */
export function allowedClientIds(setting: string | undefined): string[] {
  return [
    ...new Set(
      (setting ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ];
}

/** Does the Authorization header carry the integration token? */
export function tokenMatches(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface DirectoryRows {
  clients: { id: string; name: string; archivedAt: Date | null }[];
  workstreams: { id: string; clientId: string; name: string; reported: boolean }[];
  projects: { clientId: string; workstreamId: string; jobNumber: string }[];
}

/** The directory for the allowed, live clients, sorted so the same data gives the same answer. */
export function buildDirectory(rows: DirectoryRows, allowed: string[], now: Date): Directory {
  const ok = new Set(allowed);
  const clients = rows.clients
    .filter((c) => ok.has(c.id) && !c.archivedAt)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return {
    version: 1,
    generatedAt: now.toISOString(),
    clients: clients.map((c) => ({
      id: c.id,
      name: c.name,
      workstreams: rows.workstreams
        .filter((w) => w.clientId === c.id)
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
        .map((w) => ({ id: w.id, name: w.name, reported: w.reported })),
      jobs: rows.projects
        .filter((p) => p.clientId === c.id)
        .sort((a, b) => a.jobNumber.localeCompare(b.jobNumber))
        .map((p) => ({ jobNumber: p.jobNumber, workstreamId: p.workstreamId })),
    })),
  };
}
