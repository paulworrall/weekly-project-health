/**
 * The pipeline sync with the Reporting Hub (decision log, 8 Dec 2026), against a fake database:
 * a switched client gets its workstream marked, copies added and its own opportunities archived,
 * audited as the System; a client not yet switched, not linked, or with a bad answer is left
 * alone; and only shared clients are asked for.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  calls: [] as string[],
  audit: [] as { userId: string | null; entity: string; action: string }[],
  clients: [{ id: "acme" }],
}));

vi.mock("@/lib/prisma", () => {
  const tx = {
    workstream: {
      update: async ({ where, data }: { where: { id: string }; data: unknown }) => {
        db.calls.push(`workstream.update ${where.id} ${JSON.stringify(data)}`);
      },
    },
    pipelineOpportunity: {
      create: async ({ data }: { data: { externalId: string; source: string } }) => {
        db.calls.push(`create ${data.externalId} ${data.source}`);
        return { id: `new-${data.externalId}` };
      },
      update: async ({ where, data }: { where: { id: string }; data: { archivedAt?: Date } }) => {
        db.calls.push(`${data.archivedAt ? "archive" : "update"} ${where.id}`);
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
      client: { findMany: async () => db.clients },
      workstream: {
        findMany: async () => [
          { id: "acme-west", pipelineFromReportingHub: false },
          { id: "acme-east", pipelineFromReportingHub: false },
        ],
      },
      pipelineOpportunity: {
        findMany: async () => [
          {
            id: "w-1",
            workstreamId: "acme-west",
            source: "WPH",
            externalId: null,
            likelihood: "HIGH",
            title: "Ours",
            estimatedValue: 1000,
            possibleStart: null,
            addedOn: new Date("2026-10-01T00:00:00Z"),
            mapOwner: "Alex Example",
            clientOwner: "",
            nextSteps: "",
          },
          {
            id: "w-2",
            workstreamId: "acme-east",
            source: "WPH",
            externalId: null,
            likelihood: "LOW",
            title: "Ours, east",
            estimatedValue: null,
            possibleStart: null,
            addedOn: new Date("2026-10-01T00:00:00Z"),
            mapOwner: "Alex Example",
            clientOwner: "",
            nextSteps: "",
          },
        ],
      },
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});

import {
  problem,
  syncClientPipeline,
  syncPipelines,
  type FetchRhPipeline,
} from "@/server/pipeline-sync";

const feed = (switchedOver: boolean) => ({
  version: 1,
  generatedAt: "2026-12-08T09:00:00.000Z",
  wphClientId: "acme",
  switchedOver,
  workstreams: [
    {
      wphWorkstreamId: "acme-west",
      opportunities: [
        {
          id: "rh-1",
          likelihood: "HIGH",
          title: "Retail media",
          possibleStart: null,
          addedOn: "2026-11-02",
          mapOwner: "Sam Example",
          clientOwner: "",
          nextSteps: "",
          estimatedValueUsd: 50000,
        },
      ],
    },
  ],
});
const serve =
  (json: unknown): FetchRhPipeline =>
  async () => ({ found: true, json });

beforeEach(() => {
  db.calls = [];
  db.audit = [];
});

describe("the pipeline sync", () => {
  it("switches a linked workstream: marks it, adds copies, archives ours there", async () => {
    const r = await syncClientPipeline(serve(feed(true)), "acme");
    expect(r).toMatchObject({
      result: "saved",
      counts: { created: 1, updated: 0, archived: 1, marked: 1 },
    });
    expect(db.calls).toEqual([
      'workstream.update acme-west {"pipelineFromReportingHub":true}',
      "create rh-1 REPORTING_HUB",
      "archive w-1",
    ]);
    expect(db.audit.every((a) => a.userId === null)).toBe(true);
    expect(db.audit.map((a) => `${a.entity} ${a.action}`)).toEqual([
      "Workstream UPDATE",
      "PipelineOpportunity CREATE",
      "PipelineOpportunity ARCHIVE",
    ]);
  });

  it("leaves a client alone until it switches, or when it isn't linked", async () => {
    expect((await syncClientPipeline(serve(feed(false)), "acme")).result).toBe("not-switched");
    expect((await syncClientPipeline(async () => ({ found: false }), "acme")).result).toBe(
      "not-linked"
    );
    expect(db.calls).toEqual([]);
  });

  it("saves nothing from a bad or mismatched answer, or a failed call", async () => {
    expect((await syncClientPipeline(serve({ ...feed(true), version: 2 }), "acme")).result).toBe(
      "invalid"
    );
    expect(
      (await syncClientPipeline(serve({ ...feed(true), wphClientId: "other" }), "acme")).result
    ).toBe("invalid");
    const failing: FetchRhPipeline = async () => {
      throw new Error("The Reporting Hub answered 500 for the pipeline.");
    };
    expect(await syncClientPipeline(failing, "acme")).toMatchObject({
      result: "failed",
      message: "The Reporting Hub answered 500 for the pipeline.",
    });
    expect(db.calls).toEqual([]);
  });

  it("asks only for shared clients", async () => {
    const asked: string[] = [];
    const fetch: FetchRhPipeline = async (id) => {
      asked.push(id);
      return { found: false };
    };
    db.clients = [];
    expect(await syncPipelines(fetch, [])).toEqual([]);
    db.clients = [{ id: "acme" }];
    await syncPipelines(fetch, ["acme"]);
    expect(asked).toEqual(["acme"]);
  });
});

describe("the reason given when a sync fails", () => {
  it("is the last line of a database error, not its blank first line", () => {
    const e = new Error(
      [
        "",
        "Invalid `tx.pipelineOpportunity.create()` invocation in",
        "file.ts:34:50",
        "",
        "Unique constraint failed on the constraint: `PipelineOpportunity_externalId_key`",
      ].join("\n")
    );
    expect(problem(e)).toBe(
      "Unique constraint failed on the constraint: `PipelineOpportunity_externalId_key`"
    );
    expect(problem("plain text")).toBe("plain text");
    expect(problem(new Error(""))).toBe("Unknown error");
  });
});
