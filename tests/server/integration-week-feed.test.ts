/**
 * Loading a client's week for the Reporting Hub (decision log, 8 Dec 2026), and its endpoint:
 * a malformed week is refused; clients off the allow-list, archived or unknown aren't found; a
 * closed week reads its snapshots; the open week is built from live data like a close; a future
 * week isn't found. The endpoint needs the token and passes the week and client through.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  client: null as null | { id: string; name: string },
  period: null as null | { id: string; state: "OPEN" | "CLOSED" },
  loadedLive: 0,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    client: { findFirst: async () => db.client },
    reportingPeriod: { findUnique: async () => db.period },
    project: {
      findMany: async () => [
        { id: "p-1", jobNumber: "500001" },
        { id: "p-2", jobNumber: "500002" },
      ],
    },
    user: { findMany: async () => [{ id: "u-1", name: "Sam Example" }] },
    projectWeekSnapshot: {
      findMany: async () => [
        {
          projectId: "p-1",
          data: {
            v: 1,
            workstreamId: "acme-west",
            included: true,
            submittedThisWeek: true,
            notUpdated: false,
            entry: {
              status: "COMPLETE",
              rag: "GREEN",
              percentComplete: 100,
              updateText: "Done.",
              submittedAt: "2026-12-04T09:00:00.000Z",
              submittedById: "u-1",
            },
            spend: { percentSpent: 1.05, spendStatus: "VALUE" },
            spendExtractDate: "2026-11-30",
            risks: { open: {}, overdue: 0 },
            issues: { open: {}, overdue: 0 },
          },
        },
      ],
    },
    logWeekSnapshot: { findUnique: async () => null },
  },
}));

vi.mock("@/server/repository", () => ({
  loadRows: async () => {
    db.loadedLive++;
    return {};
  },
}));
vi.mock("@/server/rows", async () => {
  const { mockDataset } = await import("@/mocks/repository");
  return { datasetFromRows: () => mockDataset };
});

import { loadWeekFeed } from "@/server/integration";
import { mockDataset } from "@/mocks/repository";
import { weekKey } from "@/lib/week";
import { weekFeedSchema } from "@/types/integration";

const NOW = mockDataset.now;
const CURRENT = weekKey(mockDataset.currentWeek);
const sample = mockDataset.clients.find((c) => c.id === "northwind")!;

beforeEach(() => {
  db.client = { id: "acme", name: "Acme Foods" };
  db.period = { id: "per-49", state: "CLOSED" };
  db.loadedLive = 0;
});

describe("loading a client's week", () => {
  it("refuses a malformed week", async () => {
    expect(await loadWeekFeed("acme", "2026-w49", ["acme"], NOW)).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it("doesn't find clients off the allow-list, archived or unknown", async () => {
    expect(await loadWeekFeed("acme", "2026-W49", [], NOW)).toMatchObject({ status: 404 });
    db.client = null; // archived or unknown
    expect(await loadWeekFeed("acme", "2026-W49", ["acme"], NOW)).toMatchObject({ status: 404 });
  });

  it("reads a closed week from its snapshots", async () => {
    const r = await loadWeekFeed("acme", "2026-W49", ["acme"], NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(weekFeedSchema.safeParse(r.feed).success).toBe(true);
    expect(r.feed.state).toBe("CLOSED");
    expect(r.feed.projects).toEqual([
      expect.objectContaining({
        jobNumber: "500001",
        update: expect.objectContaining({ rag: "GREEN", submittedBy: "Sam Example" }),
        spend: { percentSpent: 1.05, status: "VALUE", extractDate: "2026-11-30" },
      }),
    ]);
    expect(db.loadedLive).toBe(0);
  });

  it("builds the open week from live data, like a close", async () => {
    db.client = { id: sample.id, name: sample.name };
    db.period = { id: "per-open", state: "OPEN" };
    const r = await loadWeekFeed(sample.id, CURRENT, [sample.id], NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const parsed = weekFeedSchema.safeParse(r.feed);
    expect(parsed.success, JSON.stringify(parsed.error?.issues.slice(0, 3))).toBe(true);
    expect(r.feed.state).toBe("OPEN");
    expect(r.feed.week).toBe(CURRENT);
    expect(r.feed.projects.length).toBeGreaterThan(0);
    // Only this client's projects, in reported workstreams.
    const reported = new Set(
      mockDataset.workstreams.filter((w) => w.reported && w.clientId === sample.id).map((w) => w.id)
    );
    expect(r.feed.projects.every((p) => reported.has(p.workstreamId))).toBe(true);
    expect(db.loadedLive).toBe(1);
  });

  it("doesn't find a future week, or a past one with no records", async () => {
    db.period = null;
    expect(await loadWeekFeed("acme", "2027-W10", ["acme"], NOW)).toMatchObject({ status: 404 });
    expect(await loadWeekFeed("acme", "2025-W10", ["acme"], NOW)).toMatchObject({ status: 404 });
    expect(db.loadedLive).toBe(0);
  });
});

describe("the week feed endpoint", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("INTEGRATION_TOKEN", "test-token");
    vi.stubEnv("INTEGRATION_CLIENT_IDS", "acme");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const call = async (auth: string | null, week: string, client = "acme") => {
    const { GET } = await import("@/app/api/integration/v1/weeks/[week]/route");
    return GET(
      new Request(`https://wph.example/api/integration/v1/weeks/${week}?client=${client}`, {
        headers: auth ? { authorization: auth } : {},
      }),
      { params: Promise.resolve({ week }) }
    );
  };

  it("refuses a missing or wrong token", async () => {
    expect((await call(null, "2026-W49")).status).toBe(401);
    expect((await call("Bearer nope", "2026-W49")).status).toBe(401);
  });

  it("serves the week, uncached", async () => {
    const r = await call("Bearer test-token", "2026-W49");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect((await r.json()).projects[0].jobNumber).toBe("500001");
  });

  it("passes on not found and bad requests", async () => {
    expect((await call("Bearer test-token", "2026-W49", "other")).status).toBe(404);
    expect((await call("Bearer test-token", "49")).status).toBe(400);
  });
});
