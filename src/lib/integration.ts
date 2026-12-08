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
import type { LogItem } from "@/types/domain";
import type { Directory, WeekFeed } from "@/types/integration";
import type { LogSnapshot, ProjectSnapshot } from "./snapshot";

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

export interface WeekFeedInput {
  client: { id: string; name: string };
  week: string;
  state: "OPEN" | "CLOSED";
  closesAt: Date;
  now: Date;
  /** Each project's snapshot for the week (closed), or as it would be at the close (open). */
  projects: { projectId: string; snapshot: ProjectSnapshot }[];
  log: LogSnapshot | null;
  jobNumberOf: ReadonlyMap<string, string>;
  /** User id → name, for who submitted each update. */
  userName: ReadonlyMap<string, string>;
}

/**
 * One client's week for the Reporting Hub, from the same snapshot shapes the close writes.
 * Sorted (projects by job number, log items by ref) so the same data gives the same answer.
 */
export function buildWeekFeed(input: WeekFeedInput): WeekFeed {
  const job = (projectId: string) => input.jobNumberOf.get(projectId);
  const items = (input.log?.items ?? [])
    .filter((i) => job(i.projectId))
    .sort((a, b) => a.ref.localeCompare(b.ref, "en", { numeric: true }));
  const item = (i: LogItem) => ({
    ref: i.ref,
    jobNumber: job(i.projectId)!,
    title: i.title,
    level: i.level,
    owner: i.owner,
    status: i.status,
    raisedOn: i.raisedOn,
    dueOn: i.dueOn,
    action: i.action,
    closedOn: i.closedOn,
  });
  return {
    version: 1,
    generatedAt: input.now.toISOString(),
    week: input.week,
    client: { id: input.client.id, name: input.client.name },
    state: input.state,
    closesAt: input.closesAt.toISOString(),
    projects: input.projects
      .filter((p) => job(p.projectId))
      .map(({ projectId, snapshot: s }) => ({
        jobNumber: job(projectId)!,
        workstreamId: s.workstreamId,
        included: s.included,
        submittedThisWeek: s.submittedThisWeek,
        notUpdated: s.notUpdated,
        update: s.entry
          ? {
              status: s.entry.status,
              rag: s.entry.rag,
              percentComplete: s.entry.percentComplete,
              text: s.entry.updateText,
              submittedAt: s.entry.submittedAt,
              submittedBy: s.entry.submittedById
                ? (input.userName.get(s.entry.submittedById) ?? null)
                : null,
            }
          : null,
        spend: {
          percentSpent: s.spend.spendStatus === "VALUE" ? s.spend.percentSpent : null,
          status: s.spend.spendStatus,
          extractDate: s.spendExtractDate,
        },
      }))
      .sort((a, b) => a.jobNumber.localeCompare(b.jobNumber)),
    risks: items.filter((i) => i.kind === "RISK").map(item) as WeekFeed["risks"],
    issues: items.filter((i) => i.kind === "ISSUE").map(item) as WeekFeed["issues"],
  };
}
