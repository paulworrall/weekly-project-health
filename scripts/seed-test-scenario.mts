/**
 * Test data only (9 Dec 2026): writes invented internal weeks for "Dummy Client", the client
 * shared with the Reporting Hub for testing the integration and the Full Picture agent. Run it
 * after Dummy Client's spend file is uploaded (Admin › Spend uploads, extract date 2026-11-02).
 * Shows what it would write; add --apply to write it (live database: ask Paul first). Then run
 * `npm run snapshots:backfill -- --apply` to freeze the past weeks.
 *
 *   npx tsx scripts/seed-test-scenario.mts --scenario "<folder>/Dummy_Client_scenario.json" [--apply]
 *
 * The scenario file comes from the Reporting Hub's `scripts/make-wph-test-client.ts`: the jobs in
 * its client report. For those projects this writes weeks W45 to W50 as submitted updates from
 * three invented Updaters, mostly ordinary, with planted contrasts (Paul, 9 Dec 2026):
 *   1. internally Red for resourcing while the client view stays as it is;
 *   2. late payment: Amber then Red, with a blocker issue and an overdue risk;
 *   3. not updated since W46;
 *   4. Red recovering to Green;
 *   5. completed in W49; 6. on hold from W48;
 * plus internal risks (one with no counterpart in the client log), issues and two pipeline
 * opportunities. It also switches the five Account Director workstreams to Reported and ticks the
 * same projects into the weekly report. Everything is audited as the System. Running it again
 * adds nothing new.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";

config({ path: path.join(process.cwd(), ".env.local"), quiet: true });
const { prisma } = await import("../src/lib/prisma");
const { writeAudit } = await import("../src/lib/audit-db");
const { createRow, updateRows } = await import("../src/lib/audit");
const { parseWeekKey, weekRange } = await import("../src/lib/week");

type Scenario = {
  projects: {
    jobNumber: string;
    wphWorkstream: string;
    clientView: Record<string, { rag: string | null }>;
  }[];
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  return v && !v.startsWith("--") ? v : undefined;
}

const apply = process.argv.includes("--apply");
const file = arg("--scenario");
if (!file) throw new Error("Give the scenario file with --scenario.");
const scenario = JSON.parse(readFileSync(file, "utf8")) as Scenario;

const WEEKS = ["2026-W45", "2026-W46", "2026-W47", "2026-W48", "2026-W49", "2026-W50"];
const REPORTED = ["Anna EU", "Ben Global", "Carla NA", "Dev AED", "Elena LATAM"];
const UPDATERS = [
  { name: "Sam Sample", initials: "SS", email: "sam.sample@wph-test.invalid" },
  { name: "Alex Example", initials: "AE", email: "alex.example@wph-test.invalid" },
  { name: "Jo Tester", initials: "JT", email: "jo.tester@wph-test.invalid" },
];

type Rag = "GREEN" | "AMBER" | "RED";
type Status = "IN_PROGRESS" | "ON_HOLD" | "COMPLETE";
interface Plan {
  rag: Rag[];
  status?: Status[];
  text: string[];
  /** Weeks submitted (index into WEEKS); default all. */
  weeks?: number[];
}

const ORDINARY = [
  "On track. Workshop held with the client team; next deliverable due next week.",
  "Draft shared for review; feedback expected by Thursday.",
  "Second round of amends in; sign-off planned for next week.",
  "Delivered the agreed assets; planning the next phase with the client.",
  "Steady progress; no blockers this week.",
  "Client approved the latest version; moving to build.",
];
const g = (n: number): Rag[] => Array(n).fill("GREEN");

const PLANTED: Plan[] = [
  {
    rag: ["GREEN", "GREEN", "AMBER", "RED", "RED", "RED"],
    text: [
      ORDINARY[0],
      ORDINARY[1],
      "Two of the three designers are off until January; we're behind on the toolkit.",
      "Resourcing gap not yet covered. Client hasn't been told; we're aiming to recover before the next check-in.",
      "Still short of design capacity; freelance cover requested, not confirmed.",
      "Freelance cover starts next week; delivery date at risk. Raise with the client at the next meeting.",
    ],
  },
  {
    rag: ["GREEN", "GREEN", "AMBER", "RED", "RED", "RED"],
    text: [
      ORDINARY[2],
      ORDINARY[4],
      "Two invoices unpaid since October; finance chasing.",
      "Invoices still unpaid; work continuing but we'll pause new requests if not paid by month end.",
      "No payment received; escalated to the Client Partner.",
      "Payment promised for next week; holding new work until it lands.",
    ],
  },
  {
    rag: ["GREEN", "AMBER"],
    weeks: [0, 1],
    text: ["Kick-off done; plan agreed.", "Waiting on client inputs; may slip."],
  },
  {
    rag: ["RED", "RED", "AMBER", "GREEN", "GREEN", "GREEN"],
    text: [
      "Key assets delayed by the client's agency; launch at risk.",
      "Still waiting on assets; escalated.",
      "Assets received; catching up.",
      "Back on plan after the recovery week.",
      ORDINARY[4],
      ORDINARY[3],
    ],
  },
  {
    rag: g(6),
    status: ["IN_PROGRESS", "IN_PROGRESS", "IN_PROGRESS", "IN_PROGRESS", "COMPLETE", "COMPLETE"],
    text: [
      ORDINARY[0],
      ORDINARY[1],
      ORDINARY[2],
      "Final checks with the client.",
      "Completed and signed off.",
      "Completed.",
    ],
  },
  {
    rag: ["GREEN", "GREEN", "AMBER", "AMBER", "AMBER", "AMBER"],
    status: ["IN_PROGRESS", "IN_PROGRESS", "IN_PROGRESS", "ON_HOLD", "ON_HOLD", "ON_HOLD"],
    text: [
      ORDINARY[0],
      ORDINARY[4],
      "Client reviewing the brief after a reorganisation.",
      "On hold at the client's request until their new team is in place.",
      "Still on hold; check-in booked for January.",
      "On hold.",
    ],
  },
];

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) =>
  new Date(day(d).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const thursdayOf = (week: string) => {
  const ref = parseWeekKey(week)!;
  return new Date(`${addDays(weekRange(ref).monday, 3)}T10:00:00Z`);
};

const client = await prisma.client.findFirst({
  where: { name: "Dummy Client", archivedAt: null },
  select: { id: true, name: true, riskSeq: true, issueSeq: true },
});
if (!client)
  throw new Error('No live client "Dummy Client": create it and upload its spend file first.');
const [workstreams, projects, periods] = await Promise.all([
  prisma.workstream.findMany({ where: { clientId: client.id } }),
  prisma.project.findMany({ where: { clientId: client.id } }),
  prisma.reportingPeriod.findMany({}),
]);
const periodOf = new Map(
  periods.map((p) => [`${p.isoYear}-W${String(p.isoWeek).padStart(2, "0")}`, p])
);
const missingWeeks = WEEKS.filter((w) => !periodOf.has(w));
if (missingWeeks.length) throw new Error(`No reporting period for ${missingWeeks.join(", ")}.`);
const projectOf = new Map(projects.map((p) => [p.jobNumber, p]));
const chosen = scenario.projects.map((s) => projectOf.get(s.jobNumber)).filter((p) => !!p);
const missingJobs = scenario.projects
  .filter((s) => !projectOf.has(s.jobNumber))
  .map((s) => s.jobNumber);
if (missingJobs.length)
  throw new Error(`Jobs not in Dummy Client's upload: ${missingJobs.join(", ")}.`);
const toReport = workstreams.filter((w) => REPORTED.includes(w.name) && !w.reported);

// Which project plays which part: planted ones first (by job number), the rest ordinary.
const plans = new Map<string, Plan>();
chosen.forEach((p, i) => {
  const plan: Plan =
    PLANTED[i] ??
    ({
      rag: g(6),
      text: WEEKS.map((_, w) => ORDINARY[(i + w) % ORDINARY.length]),
    } satisfies Plan);
  plans.set(p!.id, plan);
});

console.log(
  `Dummy Client (${client.id}): ${projects.length} projects, ${chosen.length} in the scenario.`
);
console.log(
  `  Reported workstreams to switch on: ${toReport.map((w) => w.name).join(", ") || "none"}`
);
chosen
  .slice(0, PLANTED.length)
  .forEach((p, i) => console.log(`  Planted ${i + 1}: job ${p!.jobNumber} (${p!.name})`));
if (!apply) {
  console.log("Nothing changed. Run again with --apply to write it (live database).");
  await prisma.$disconnect();
  process.exit(0);
}

const now = new Date();
await prisma.$transaction(
  async (tx) => {
    const audit = [];
    // Updaters (no password: they can't sign in).
    const users = [];
    for (const u of UPDATERS) {
      const existing = await tx.user.findUnique({ where: { email: u.email } });
      const user =
        existing ??
        (await tx.user.create({
          data: { ...u, role: "UPDATER", mustChangePassword: false, passwordHash: null },
        }));
      if (!existing) audit.push(createRow("User", user.id, `${u.name} (test data)`));
      users.push(user);
    }
    for (const w of toReport) {
      await tx.workstream.update({ where: { id: w.id }, data: { reported: true } });
      audit.push(...updateRows("Workstream", w.id, { reported: false }, { reported: true }));
    }
    for (const p of chosen) {
      if (!p!.includeInReport) {
        await tx.project.update({ where: { id: p!.id }, data: { includeInReport: true } });
        audit.push(
          ...updateRows("Project", p!.id, { includeInReport: false }, { includeInReport: true })
        );
      }
    }
    // Weekly updates.
    let weekly = 0;
    for (const [i, p] of chosen.entries()) {
      const plan = plans.get(p!.id)!;
      const weeksDone = plan.weeks ?? WEEKS.map((_, w) => w);
      let complete = 10 + (i % 4) * 10;
      for (const [w, week] of WEEKS.entries()) {
        if (!weeksDone.includes(w)) continue;
        const k = weeksDone.indexOf(w);
        const status = plan.status?.[k] ?? "IN_PROGRESS";
        complete = status === "COMPLETE" ? 100 : Math.min(90, complete + 10);
        const data = {
          status,
          rag: plan.rag[k] ?? "GREEN",
          percentComplete: complete,
          updateText: plan.text[k] ?? ORDINARY[0],
          state: "SUBMITTED" as const,
          submittedAt: thursdayOf(week),
          submittedById: users[i % users.length].id,
          notUpdated: false,
        };
        const period = periodOf.get(week)!;
        const existing = await tx.projectWeek.findUnique({
          where: { projectId_periodId: { projectId: p!.id, periodId: period.id } },
        });
        if (existing) continue;
        const row = await tx.projectWeek.create({
          data: { projectId: p!.id, periodId: period.id, ...data },
        });
        audit.push(createRow("ProjectWeek", row.id, `${p!.jobNumber} ${week} (test data)`));
        weekly++;
      }
    }
    // Risks and issues (internal), refs from the client's counters.
    const [p1, p2, , p4, , , p7] = chosen;
    const logs = [
      {
        kind: "risk",
        p: p1,
        title: "Design resourcing gap",
        level: "HIGH",
        status: "OPEN",
        raisedOn: "2026-11-17",
        dueOn: "2026-12-18",
        action: "Freelance cover requested; review weekly.",
        closedOn: null,
      },
      {
        kind: "risk",
        p: p2,
        title: "Late payment of invoices",
        level: "HIGH",
        status: "OPEN",
        raisedOn: "2026-11-18",
        dueOn: "2026-12-04",
        action: "Finance chasing; Client Partner escalating.",
        closedOn: null,
      },
      {
        kind: "risk",
        p: p7 ?? p1,
        title: "Key client contact leaving in January",
        level: "MEDIUM",
        status: "OPEN",
        raisedOn: "2026-11-25",
        dueOn: "2027-01-15",
        action: "Ask for a named successor and a handover meeting.",
        closedOn: null,
      },
      {
        kind: "risk",
        p: p4,
        title: "Scope creep on the toolkit",
        level: "MEDIUM",
        status: "CLOSED",
        raisedOn: "2026-11-03",
        dueOn: "2026-11-20",
        action: "Change request agreed with the client.",
        closedOn: "2026-11-26",
      },
      {
        kind: "issue",
        p: p2,
        title: "Invoices unpaid since October",
        level: "BLOCKER",
        status: "OPEN",
        raisedOn: "2026-11-24",
        dueOn: "2026-12-05",
        action: "Hold new requests until paid.",
        closedOn: null,
      },
      {
        kind: "issue",
        p: p4,
        title: "Asset delivery delayed by the client's agency",
        level: "HIGH",
        status: "CLOSED",
        raisedOn: "2026-11-03",
        dueOn: "2026-11-13",
        action: "Escalated; assets received 18 Nov.",
        closedOn: "2026-11-18",
      },
    ];
    let riskSeq = client.riskSeq;
    let issueSeq = client.issueSeq;
    let logCount = 0;
    for (const l of logs) {
      const model = l.kind === "risk" ? tx.riskItem : tx.issueItem;
      const exists = await (model as typeof tx.riskItem).findFirst({
        where: { clientId: client.id, title: l.title },
      });
      if (exists) continue;
      const ref =
        l.kind === "risk"
          ? `R-${String(++riskSeq).padStart(3, "0")}`
          : `I-${String(++issueSeq).padStart(3, "0")}`;
      const data = {
        clientId: client.id,
        projectId: l.p!.id,
        ref,
        title: l.title,
        level: l.level,
        owner: l.kind === "risk" ? "Sam Sample" : "Alex Example",
        status: l.status,
        raisedOn: day(l.raisedOn),
        dueOn: l.dueOn ? day(l.dueOn) : null,
        action: l.action,
        closedOn: l.closedOn ? day(l.closedOn) : null,
      };
      const row =
        l.kind === "risk"
          ? await tx.riskItem.create({ data: data as never })
          : await tx.issueItem.create({ data: data as never });
      audit.push(
        createRow(
          l.kind === "risk" ? "RiskItem" : "IssueItem",
          row.id,
          `${ref} ${l.title} (test data)`
        )
      );
      logCount++;
    }
    await tx.client.update({ where: { id: client.id }, data: { riskSeq, issueSeq } });
    // Two pipeline opportunities of our own (copied to the Reporting Hub later by its import).
    const ws = (name: string) => workstreams.find((w) => w.name === name)!;
    const opps = [
      {
        workstreamId: ws("Anna EU").id,
        likelihood: "HIGH",
        title: "Loyalty programme phase 2",
        estimatedValue: 250_000,
        possibleStart: "2027-02-01",
        addedOn: "2026-10-12",
        mapOwner: "Sam Sample",
        clientOwner: "Client CRM lead",
        nextSteps: "Proposal due mid-December.",
      },
      {
        workstreamId: ws("Carla NA").id,
        likelihood: "MEDIUM",
        title: "Retail media test with two partners",
        estimatedValue: 90_000,
        possibleStart: "2027-03-01",
        addedOn: "2026-11-20",
        mapOwner: "Alex Example",
        clientOwner: "",
        nextSteps: "Scoping call booked.",
      },
    ];
    let oppCount = 0;
    for (const o of opps) {
      const exists = await tx.pipelineOpportunity.findFirst({
        where: { workstreamId: o.workstreamId, title: o.title },
      });
      if (exists) continue;
      const row = await tx.pipelineOpportunity.create({
        data: {
          ...o,
          likelihood: o.likelihood as never,
          possibleStart: day(o.possibleStart),
          addedOn: day(o.addedOn),
        },
      });
      audit.push(createRow("PipelineOpportunity", row.id, `${o.title} (test data)`));
      oppCount++;
    }
    await writeAudit(tx, null, audit, now);
    console.log(
      `Wrote ${weekly} weekly update(s), ${logCount} risk(s)/issue(s), ${oppCount} opportunity(ies); switched ${toReport.length} workstream(s) to Reported.`
    );
  },
  { timeout: 120_000, maxWait: 10_000 }
);
console.log("Now run: npm run snapshots:backfill -- --apply");
await prisma.$disconnect();
