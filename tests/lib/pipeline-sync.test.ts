/**
 * Showing the Reporting Hub's pipeline here read-only (decision log, 8 Dec 2026): nothing changes
 * until the client switches over; then linked workstreams are marked, copies are added, updated
 * and archived to match, our own opportunities there are archived, and unlinked workstreams keep
 * ours. The formats agreed with the Reporting Hub are checked too.
 */
import { describe, expect, it } from "vitest";
import { planIsEmpty, planPipelineSync, type StoredOpportunity } from "@/lib/pipeline-sync";
import { rhPipelineSchema, wphPipelineSchema, type RhPipeline } from "@/types/integration";

const rhOpp = (
  id: string,
  p: Partial<RhPipeline["workstreams"][number]["opportunities"][number]> = {}
) => ({
  id,
  likelihood: "HIGH" as const,
  title: `Opportunity ${id}`,
  possibleStart: null,
  addedOn: "2026-11-02",
  mapOwner: "Sam Example",
  clientOwner: "",
  nextSteps: "",
  estimatedValueUsd: 50_000,
  ...p,
});

const rh = (switchedOver: boolean, workstreams: RhPipeline["workstreams"]): RhPipeline => ({
  version: 1,
  generatedAt: "2026-12-08T09:00:00.000Z",
  wphClientId: "acme",
  switchedOver,
  workstreams,
});

const stored = (id: string, p: Partial<StoredOpportunity>): StoredOpportunity => ({
  id,
  workstreamId: "acme-west",
  source: "WPH",
  externalId: null,
  likelihood: "HIGH",
  title: `Ours ${id}`,
  estimatedValue: 10_000,
  possibleStart: null,
  addedOn: "2026-10-01",
  mapOwner: "Alex Example",
  clientOwner: "",
  nextSteps: "",
  ...p,
});

const workstreams = [
  { id: "acme-west", pipelineFromReportingHub: false },
  { id: "acme-east", pipelineFromReportingHub: false },
];

describe("before the switch", () => {
  it("changes nothing: we keep our own pipeline", () => {
    const plan = planPipelineSync({
      rh: rh(false, [{ wphWorkstreamId: "acme-west", opportunities: [rhOpp("rh-1")] }]),
      workstreams,
      opportunities: [stored("w-1", {})],
    });
    expect(plan.switchedOver).toBe(false);
    expect(planIsEmpty(plan)).toBe(true);
  });
});

describe("after the switch", () => {
  const plan = planPipelineSync({
    rh: rh(true, [
      {
        wphWorkstreamId: "acme-west",
        opportunities: [rhOpp("rh-1"), rhOpp("rh-2", { estimatedValueUsd: null })],
      },
      { wphWorkstreamId: "not-ours", opportunities: [rhOpp("rh-9")] },
    ]),
    workstreams,
    opportunities: [stored("w-1", {}), stored("w-2", { workstreamId: "acme-east" })],
  });

  it("marks linked workstreams and adds the Reporting Hub's opportunities", () => {
    expect(plan.markOn).toEqual(["acme-west"]);
    expect(plan.create.map((c) => [c.externalId, c.workstreamId, c.estimatedValue])).toEqual([
      ["rh-1", "acme-west", 50_000],
      ["rh-2", "acme-west", null],
    ]);
  });

  it("archives our own there, and keeps ours in workstreams that aren't linked", () => {
    expect(plan.archiveOriginals.map((o) => o.id)).toEqual(["w-1"]);
  });

  it("ignores workstreams it doesn't know", () => {
    expect(plan.create.some((c) => c.externalId === "rh-9")).toBe(false);
  });

  it("updates changed copies, archives ones that are gone, and is quiet when nothing changed", () => {
    const now = [
      stored("c-1", {
        source: "REPORTING_HUB",
        externalId: "rh-1",
        title: "Opportunity rh-1",
        estimatedValue: 50_000,
        addedOn: "2026-11-02",
        mapOwner: "Sam Example",
      }),
      stored("c-3", { source: "REPORTING_HUB", externalId: "rh-3" }),
    ];
    const next = planPipelineSync({
      rh: rh(true, [
        { wphWorkstreamId: "acme-west", opportunities: [rhOpp("rh-1", { likelihood: "LOW" })] },
      ]),
      workstreams: [{ id: "acme-west", pipelineFromReportingHub: true }, workstreams[1]],
      opportunities: now,
    });
    expect(next.update.map((u) => [u.id, u.fields.likelihood])).toEqual([["c-1", "LOW"]]);
    expect(next.archiveCopies.map((c) => c.id)).toEqual(["c-3"]);
    const same = planPipelineSync({
      rh: rh(true, [{ wphWorkstreamId: "acme-west", opportunities: [rhOpp("rh-1")] }]),
      workstreams: [{ id: "acme-west", pipelineFromReportingHub: true }, workstreams[1]],
      opportunities: [now[0]],
    });
    expect(planIsEmpty(same)).toBe(true);
  });

  it("unmarks a workstream that is no longer linked and archives its copies", () => {
    const p = planPipelineSync({
      rh: rh(true, []),
      workstreams: [{ id: "acme-west", pipelineFromReportingHub: true }],
      opportunities: [stored("c-1", { source: "REPORTING_HUB", externalId: "rh-1" })],
    });
    expect(p.markOff).toEqual(["acme-west"]);
    expect(p.archiveCopies.map((c) => c.id)).toEqual(["c-1"]);
  });
});

describe("the formats agreed with the Reporting Hub", () => {
  it("accept the shapes and refuse anything else", () => {
    const good = rh(true, [{ wphWorkstreamId: "acme-west", opportunities: [rhOpp("rh-1")] }]);
    expect(rhPipelineSchema.safeParse(good).success).toBe(true);
    expect(rhPipelineSchema.safeParse({ ...good, version: 2 }).success).toBe(false);
    expect(
      rhPipelineSchema.safeParse({
        ...good,
        workstreams: [
          { wphWorkstreamId: "x", opportunities: [rhOpp("a", { estimatedValueUsd: 1.5 })] },
        ],
      }).success
    ).toBe(false);
    expect(
      wphPipelineSchema.safeParse({
        version: 1,
        generatedAt: "2026-12-08T09:00:00.000Z",
        client: { id: "acme", name: "Acme Foods" },
        opportunities: [
          {
            id: "w-1",
            workstreamId: "acme-west",
            likelihood: "MEDIUM",
            title: "Retail media",
            possibleStart: "2027-02-01",
            addedOn: "2026-10-01",
            mapOwner: "Alex Example",
            clientOwner: "",
            nextSteps: "",
            estimatedValue: null,
          },
        ],
      }).success
    ).toBe(true);
  });
});

describe("switching back (the Reporting Hub unlinked the client)", () => {
  const marked = [{ id: "acme-west", pipelineFromReportingHub: true }, workstreams[1]];
  const copy = stored("c-1", { source: "REPORTING_HUB", externalId: "rh-1" });
  const original = stored("w-1", {});
  const elsewhere = stored("w-9", { workstreamId: "acme-east" });

  it("unmarks, archives the copies and restores our own archived at the switch", () => {
    for (const rhNow of [null, rh(false, [])]) {
      const p = planPipelineSync({
        rh: rhNow,
        workstreams: marked,
        opportunities: [copy],
        archivedBySync: [original, elsewhere],
      });
      expect(p.markOff).toEqual(["acme-west"]);
      expect(p.archiveCopies.map((c) => c.id)).toEqual(["c-1"]);
      expect(p.restoreOriginals.map((o) => o.id)).toEqual(["w-1"]);
      expect(p.create).toEqual([]);
    }
  });

  it("does nothing for a client that was never switched", () => {
    expect(
      planIsEmpty(
        planPipelineSync({
          rh: null,
          workstreams,
          opportunities: [original],
          archivedBySync: [],
        })
      )
    ).toBe(true);
  });
});
