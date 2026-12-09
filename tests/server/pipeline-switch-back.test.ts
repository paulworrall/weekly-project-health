/**
 * Switching a client back when the Reporting Hub no longer links it (8 Dec 2026), against a fake
 * database: the workstream is unmarked, the copy archived and our own opportunity restored,
 * audited as the System; a failed call changes nothing.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  calls: [] as string[],
  audit: [] as { userId: string | null; entity: string; action: string }[],
}));

const row = (id: string, source: string, archived: boolean) => ({
  id,
  workstreamId: "acme-west",
  source,
  externalId: source === "WPH" ? null : `rh-${id}`,
  likelihood: "HIGH",
  title: `Opportunity ${id}`,
  estimatedValue: 1000,
  possibleStart: null,
  addedOn: new Date("2026-10-01T00:00:00Z"),
  mapOwner: "Alex Example",
  clientOwner: "",
  nextSteps: "",
  archivedAt: archived ? new Date("2026-12-08T10:00:00Z") : null,
});

vi.mock("@/lib/prisma", () => {
  const tx = {
    workstream: {
      update: async ({ where, data }: { where: { id: string }; data: unknown }) => {
        db.calls.push(`workstream ${where.id} ${JSON.stringify(data)}`);
      },
    },
    pipelineOpportunity: {
      create: async () => ({ id: "x" }),
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { archivedAt?: Date | null };
      }) => {
        db.calls.push(`${data.archivedAt ? "archive" : "restore"} ${where.id}`);
      },
    },
    auditEvent: {
      createMany: async ({ data }: { data: typeof db.audit }) => {
        db.audit.push(...data);
        return { count: data.length };
      },
    },
  };
  return {
    prisma: {
      workstream: {
        findMany: async () => [{ id: "acme-west", pipelineFromReportingHub: true }],
      },
      pipelineOpportunity: {
        // Live rows, or (asked with archivedAt: { not: null }) the ones the switch archived.
        findMany: async ({ where }: { where: { archivedAt: unknown } }) =>
          where.archivedAt === null
            ? [row("copy", "REPORTING_HUB", false)]
            : [row("ours", "WPH", true)],
      },
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});

import { syncClientPipeline, type FetchRhPipeline } from "@/server/pipeline-sync";

beforeEach(() => {
  db.calls = [];
  db.audit = [];
});

describe("switching back", () => {
  it("unmarks, archives the copy and restores ours when the Reporting Hub unlinks", async () => {
    const r = await syncClientPipeline(async () => ({ found: false }), "acme");
    expect(r).toMatchObject({
      result: "switched-back",
      counts: { created: 0, archived: 1, restored: 1, marked: 1 },
    });
    expect(db.calls).toEqual([
      'workstream acme-west {"pipelineFromReportingHub":false}',
      "restore ours",
      "archive copy",
    ]);
    expect(db.audit.map((a) => `${a.entity} ${a.action}`)).toEqual([
      "Workstream UPDATE",
      "PipelineOpportunity RESTORE",
      "PipelineOpportunity ARCHIVE",
    ]);
    expect(db.audit.every((a) => a.userId === null)).toBe(true);
  });

  it("changes nothing when the call fails", async () => {
    const failing: FetchRhPipeline = async () => {
      throw new Error("The Reporting Hub answered 500 for the pipeline.");
    };
    expect((await syncClientPipeline(failing, "acme")).result).toBe("failed");
    expect(db.calls).toEqual([]);
  });
});
