/**
 * The weekly feed for the Reporting Hub (decision log, 8 Dec 2026): built from the same snapshot
 * shapes the close writes; submitter names, not ids; % spend only when it is a value; risks and
 * issues split and sorted by ref; projects of other clients left out; and the agreed shape.
 */
import { describe, expect, it } from "vitest";
import { buildWeekFeed, type WeekFeedInput } from "@/lib/integration";
import type { LogItem } from "@/types/domain";
import type { LogSnapshot, ProjectSnapshot } from "@/lib/snapshot";
import { weekFeedSchema } from "@/types/integration";

const snap = (p: Partial<ProjectSnapshot> = {}): ProjectSnapshot => ({
  v: 1,
  workstreamId: "acme-west",
  included: true,
  submittedThisWeek: true,
  notUpdated: false,
  entry: {
    status: "IN_PROGRESS",
    rag: "AMBER",
    percentComplete: 40,
    updateText: "Waiting on the client's sign-off.",
    submittedAt: "2026-12-03T10:00:00.000Z",
    submittedById: "u-1",
  },
  spend: { percentSpent: 0.62, spendStatus: "VALUE" },
  spendExtractDate: "2026-11-30",
  risks: { open: {}, overdue: 0 },
  issues: { open: {}, overdue: 0 },
  ...p,
});

const item = (p: Partial<LogItem>): LogItem =>
  ({
    id: p.ref ?? "x",
    kind: "RISK",
    ref: "R-001",
    clientId: "acme",
    projectId: "p-1",
    title: "Late assets",
    level: "HIGH",
    owner: "Sam Example",
    status: "OPEN",
    raisedOn: "2026-11-20",
    dueOn: null,
    action: "Chase weekly.",
    closedOn: null,
    archivedAt: null,
    ...p,
  }) as LogItem;

const log: LogSnapshot = {
  v: 1,
  items: [
    item({ ref: "R-010" }),
    item({ ref: "R-002", projectId: "p-2", level: "LOW", dueOn: "2026-12-20" }),
    item({ ref: "I-001", kind: "ISSUE", level: "BLOCKER", status: "ON_PAUSE" }),
    item({ ref: "R-003", projectId: "p-elsewhere" }),
  ],
  risks: { open: 0, byLevel: {}, overdue: 0, raisedThisWeek: 0, closedThisWeek: 0, averageAge: 0 },
  issues: { open: 0, byLevel: {}, overdue: 0, raisedThisWeek: 0, closedThisWeek: 0, averageAge: 0 },
};

const input: WeekFeedInput = {
  client: { id: "acme", name: "Acme Foods" },
  week: "2026-W49",
  state: "CLOSED",
  closesAt: new Date("2026-12-04T23:59:00Z"),
  now: new Date("2026-12-08T09:00:00Z"),
  projects: [
    {
      projectId: "p-2",
      snapshot: snap({
        entry: null,
        notUpdated: true,
        submittedThisWeek: false,
        spend: { percentSpent: null, spendStatus: "NO_BUDGET" },
      }),
    },
    { projectId: "p-1", snapshot: snap() },
    { projectId: "p-elsewhere", snapshot: snap() },
  ],
  log,
  jobNumberOf: new Map([
    ["p-1", "500001"],
    ["p-2", "500002"],
  ]),
  userName: new Map([["u-1", "Sam Example"]]),
};

describe("the weekly feed", () => {
  const feed = buildWeekFeed(input);

  it("is in the shape agreed with the Reporting Hub", () => {
    const r = weekFeedSchema.safeParse(feed);
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    expect(feed).toMatchObject({
      version: 1,
      week: "2026-W49",
      state: "CLOSED",
      closesAt: "2026-12-04T23:59:00.000Z",
      client: { id: "acme", name: "Acme Foods" },
    });
  });

  it("gives each project's update with the submitter's name, sorted by job number", () => {
    expect(feed.projects.map((p) => p.jobNumber)).toEqual(["500001", "500002"]);
    expect(feed.projects[0]).toEqual({
      jobNumber: "500001",
      workstreamId: "acme-west",
      included: true,
      submittedThisWeek: true,
      notUpdated: false,
      update: {
        status: "IN_PROGRESS",
        rag: "AMBER",
        percentComplete: 40,
        text: "Waiting on the client's sign-off.",
        submittedAt: "2026-12-03T10:00:00.000Z",
        submittedBy: "Sam Example",
      },
      spend: { percentSpent: 0.62, status: "VALUE", extractDate: "2026-11-30" },
    });
  });

  it("shows a project with no update yet, and % spend only when it is a value", () => {
    expect(feed.projects[1]).toMatchObject({
      update: null,
      notUpdated: true,
      spend: { percentSpent: null, status: "NO_BUDGET" },
    });
  });

  it("splits risks and issues, sorted by ref, with job numbers", () => {
    expect(feed.risks.map((r) => [r.ref, r.jobNumber])).toEqual([
      ["R-002", "500002"],
      ["R-010", "500001"],
    ]);
    expect(feed.issues).toEqual([
      {
        ref: "I-001",
        jobNumber: "500001",
        title: "Late assets",
        level: "BLOCKER",
        owner: "Sam Example",
        status: "ON_PAUSE",
        raisedOn: "2026-11-20",
        dueOn: null,
        action: "Chase weekly.",
        closedOn: null,
      },
    ]);
  });

  it("leaves out anything not on the client's projects", () => {
    expect(JSON.stringify(feed)).not.toContain("R-003");
    expect(feed.projects).toHaveLength(2);
  });

  it("leaves the submitter empty when the person isn't known", () => {
    const f = buildWeekFeed({ ...input, userName: new Map() });
    expect(f.projects[0].update?.submittedBy).toBeNull();
  });
});
