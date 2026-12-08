/**
 * The directory shared with the Reporting Hub (decision log, 8 Dec 2026): only allowed, live
 * clients; workstreams with their reported flag; job numbers with their workstream; nothing
 * else; the agreed shape; and the token check.
 */
import { describe, expect, it } from "vitest";
import {
  allowedClientIds,
  buildDirectory,
  tokenMatches,
  type DirectoryRows,
} from "@/lib/integration";
import { directorySchema } from "@/types/integration";

const NOW = new Date("2026-12-08T09:00:00Z");

const rows: DirectoryRows = {
  clients: [
    { id: "acme", name: "Acme Foods", archivedAt: null },
    { id: "globex", name: "Globex", archivedAt: null },
    { id: "old", name: "Old Client", archivedAt: new Date("2026-11-01") },
  ],
  workstreams: [
    { id: "acme-west", clientId: "acme", name: "West", reported: true },
    { id: "acme-other", clientId: "acme", name: "Other", reported: false },
    { id: "acme-east", clientId: "acme", name: "East", reported: true },
    { id: "globex-main", clientId: "globex", name: "Main", reported: true },
    { id: "old-ws", clientId: "old", name: "Gone", reported: true },
  ],
  projects: [
    { clientId: "acme", workstreamId: "acme-west", jobNumber: "500002" },
    { clientId: "acme", workstreamId: "acme-east", jobNumber: "500001" },
    { clientId: "acme", workstreamId: "acme-other", jobNumber: "500003" },
    { clientId: "globex", workstreamId: "globex-main", jobNumber: "600001" },
    { clientId: "old", workstreamId: "old-ws", jobNumber: "700001" },
  ],
};

describe("the allow-list", () => {
  it("reads comma-separated ids, dropping blanks and repeats", () => {
    expect(allowedClientIds(" acme, ,globex,acme ")).toEqual(["acme", "globex"]);
  });
  it("shares nothing when empty or missing", () => {
    expect(allowedClientIds("")).toEqual([]);
    expect(allowedClientIds(undefined)).toEqual([]);
    expect(buildDirectory(rows, [], NOW).clients).toEqual([]);
  });
});

describe("the directory", () => {
  it("shares only allowed, live clients, sorted, with every workstream and job", () => {
    const d = buildDirectory(rows, ["acme", "old"], NOW);
    expect(d).toEqual({
      version: 1,
      generatedAt: "2026-12-08T09:00:00.000Z",
      clients: [
        {
          id: "acme",
          name: "Acme Foods",
          workstreams: [
            { id: "acme-east", name: "East", reported: true },
            { id: "acme-other", name: "Other", reported: false },
            { id: "acme-west", name: "West", reported: true },
          ],
          jobs: [
            { jobNumber: "500001", workstreamId: "acme-east" },
            { jobNumber: "500002", workstreamId: "acme-west" },
            { jobNumber: "500003", workstreamId: "acme-other" },
          ],
        },
      ],
    });
  });

  it("is in the shape agreed with the Reporting Hub, and carries nothing else", () => {
    const d = buildDirectory(rows, ["acme", "globex"], NOW);
    expect(directorySchema.safeParse(d).success).toBe(true);
    const text = JSON.stringify(d);
    for (const word of [
      "percent",
      "rag",
      "status",
      "update",
      "risk",
      "issue",
      "pipeline",
      'name":"Project',
    ])
      expect(text.toLowerCase()).not.toContain(`"${word}`);
  });

  it("refuses anything outside the agreed shape", () => {
    const d = buildDirectory(rows, ["acme"], NOW);
    expect(directorySchema.safeParse({ ...d, version: 2 }).success).toBe(false);
    expect(
      directorySchema.safeParse({
        ...d,
        clients: [{ ...d.clients[0], jobs: [{ jobNumber: "1", workstreamId: "x", name: "y" }] }],
      }).success
    ).toBe(false);
  });
});

describe("the token", () => {
  it("must match exactly", () => {
    expect(tokenMatches("Bearer s3cret", "s3cret")).toBe(true);
    expect(tokenMatches("Bearer s3cre", "s3cret")).toBe(false);
    expect(tokenMatches("s3cret", "s3cret")).toBe(false);
    expect(tokenMatches(null, "s3cret")).toBe(false);
  });
  it("refuses every call when no token is set", () => {
    expect(tokenMatches("Bearer ", undefined)).toBe(false);
    expect(tokenMatches("Bearer ", "")).toBe(false);
  });
});
