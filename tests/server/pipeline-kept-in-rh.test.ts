/**
 * A pipeline kept in the Reporting Hub is read-only here (decision log, 8 Dec 2026): adding to a
 * switched workstream, and changing or archiving a copy or anything in a switched workstream,
 * are refused on the server, whatever the page shows. Our own pipeline elsewhere still saves.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  workstream: null as null | Record<string, unknown>,
  opportunity: null as null | Record<string, unknown>,
  writes: 0,
}));

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/server/guards", () => ({
  editorViewer: async () => ({ viewer: { id: "u-1", role: "UPDATER" }, error: null }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workstream: { findUnique: async () => db.workstream },
    pipelineOpportunity: { findUnique: async () => db.opportunity },
    auditEvent: { findFirst: async () => null },
    $transaction: async (fn: (tx: unknown) => unknown) => {
      db.writes++;
      const row = {
        id: "new",
        workstreamId: "acme-west",
        likelihood: "HIGH",
        title: "Retail media",
        estimatedValue: 1000,
        possibleStart: null,
        addedOn: new Date("2026-12-01T00:00:00Z"),
        mapOwner: "",
        clientOwner: "",
        nextSteps: "",
        createdAt: new Date(),
        archivedAt: null,
        updatedAt: new Date(),
      };
      return fn({
        pipelineOpportunity: { create: async () => row, update: async () => row },
        auditEvent: { createMany: async () => ({ count: 1 }) },
      });
    },
  },
}));

import { archivePipelineAction, savePipelineAction } from "@/server/actions/weekly";
import { currentWeek, weekKey } from "@/lib/week";

const WEEK = weekKey(currentWeek(new Date()));
const values = {
  likelihood: "HIGH",
  title: "Retail media",
  estimatedValue: "1000",
  possibleStart: "",
  addedOn: "2026-12-01",
  mapOwner: "Sam Example",
  clientOwner: "",
  nextSteps: "",
};
const ws = (pipelineFromReportingHub: boolean) => ({
  id: "acme-west",
  reported: true,
  pipelineFromReportingHub,
  client: { archivedAt: null },
});
const opp = (source: string, pipelineFromReportingHub: boolean) => ({
  id: "o-1",
  workstreamId: "acme-west",
  source,
  archivedAt: null,
  updatedAt: new Date("2026-12-01T10:00:00Z"),
  title: "Retail media",
  workstream: { pipelineFromReportingHub },
});
const version = "2026-12-01T10:00:00.000Z";

beforeEach(() => {
  db.workstream = null;
  db.opportunity = null;
  db.writes = 0;
});

describe("a pipeline kept in the Reporting Hub", () => {
  it("refuses a new opportunity in a switched workstream", async () => {
    db.workstream = ws(true);
    const r = await savePipelineAction({
      workstreamId: "acme-west",
      id: null,
      weekKey: WEEK,
      version: null,
      values,
    });
    expect(r).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(db.writes).toBe(0);
  });

  it("refuses changing or archiving a copy, or anything in a switched workstream", async () => {
    for (const o of [opp("REPORTING_HUB", false), opp("WPH", true)]) {
      db.opportunity = o;
      const save = await savePipelineAction({
        workstreamId: "acme-west",
        id: "o-1",
        weekKey: WEEK,
        version,
        values,
      });
      expect(save).toMatchObject({ ok: false, code: "FORBIDDEN" });
      const archive = await archivePipelineAction({ id: "o-1", weekKey: WEEK, version });
      expect(archive).toMatchObject({ ok: false, code: "FORBIDDEN" });
    }
    expect(db.writes).toBe(0);
  });

  it("still saves our own pipeline in workstreams that aren't switched", async () => {
    db.workstream = ws(false);
    const r = await savePipelineAction({
      workstreamId: "acme-west",
      id: null,
      weekKey: WEEK,
      version: null,
      values,
    });
    expect(r.ok).toBe(true);
    expect(db.writes).toBe(1);
  });
});
