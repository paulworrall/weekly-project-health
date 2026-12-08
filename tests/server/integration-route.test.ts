/**
 * GET /api/integration/v1/directory (decision log, 8 Dec 2026): refused without the right token
 * or when none is set; reads only the allowed clients; never cached; one log line per call; and
 * the sign-in gate lets it through to check its own token.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const db = vi.hoisted(() => ({ calls: [] as { model: string; where: unknown }[] }));

vi.mock("@/lib/prisma", () => {
  const model = (name: string, rows: Record<string, unknown>[]) => ({
    findMany: async ({ where }: { where: unknown }) => {
      db.calls.push({ model: name, where });
      return rows;
    },
  });
  return {
    prisma: {
      client: model("client", [{ id: "acme", name: "Acme Foods", archivedAt: null }]),
      workstream: model("workstream", [
        { id: "acme-west", clientId: "acme", name: "West", reported: true },
      ]),
      project: model("project", [
        { clientId: "acme", workstreamId: "acme-west", jobNumber: "500001" },
      ]),
    },
  };
});

import { GET } from "@/app/api/integration/v1/directory/route";
import { proxy } from "@/proxy";

const URL_ = "https://wph.example/api/integration/v1/directory";
const call = (auth?: string) =>
  GET(new Request(URL_, { headers: auth ? { authorization: auth } : {} }));

beforeEach(() => {
  db.calls = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("INTEGRATION_TOKEN", "test-token");
  vi.stubEnv("INTEGRATION_CLIENT_IDS", "acme");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the directory endpoint", () => {
  it("refuses a missing or wrong token, reading nothing", async () => {
    for (const auth of [undefined, "Bearer wrong", "test-token"]) {
      const r = await call(auth);
      expect(r.status).toBe(401);
    }
    expect(db.calls).toEqual([]);
  });

  it("refuses every call when no token is set", async () => {
    vi.stubEnv("INTEGRATION_TOKEN", "");
    expect((await call("Bearer ")).status).toBe(401);
    expect(db.calls).toEqual([]);
  });

  it("shares the allowed clients, uncached, with one log line", async () => {
    const r = await call("Bearer test-token");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const body = await r.json();
    expect(body.clients).toEqual([
      {
        id: "acme",
        name: "Acme Foods",
        workstreams: [{ id: "acme-west", name: "West", reported: true }],
        jobs: [{ jobNumber: "500001", workstreamId: "acme-west" }],
      },
    ]);
    // Only the allowed clients are read.
    expect(db.calls.find((c) => c.model === "client")?.where).toEqual({ id: { in: ["acme"] } });
    expect(console.log).toHaveBeenCalledWith(
      "[integration] directory: shared 1 client(s), 1 job(s)"
    );
  });

  it("reads nothing and shares nothing when the allow-list is empty", async () => {
    vi.stubEnv("INTEGRATION_CLIENT_IDS", "");
    const r = await call("Bearer test-token");
    expect(r.status).toBe(200);
    expect((await r.json()).clients).toEqual([]);
    expect(db.calls).toEqual([]);
  });

  it("is let through the sign-in gate to check its own token", () => {
    const res = proxy(new NextRequest(URL_));
    expect(res.headers.get("location")).toBeNull();
  });
});
