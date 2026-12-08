/**
 * The directory shared with the Reporting Hub (decision log, 8 Dec 2026): the allowed clients,
 * their workstreams and which workstream each job number is in. No project names, figures, RAG,
 * updates or log entries. The Reporting Hub uses it to match its clients and workstreams with
 * ours (its `npm run wph:match`).
 *
 * This shape is a contract: it must stay identical to the Reporting Hub's copy in
 * `src/types/wph-directory.ts`. Change both together, with a new `version`.
 */
import { z } from "zod";

const id = z.string().trim().min(1).max(200);

export const directorySchema = z
  .object({
    version: z.literal(1),
    generatedAt: z.iso.datetime({ offset: true }),
    clients: z.array(
      z
        .object({
          id,
          name: z.string().trim().min(1).max(200),
          workstreams: z.array(
            z
              .object({
                id,
                name: z.string().trim().min(1).max(200),
                reported: z.boolean(),
              })
              .strict()
          ),
          jobs: z.array(z.object({ jobNumber: id, workstreamId: id }).strict()),
        })
        .strict()
    ),
  })
  .strict();

export type Directory = z.infer<typeof directorySchema>;

// ── Weekly feed (decision log, 8 Dec 2026) ─────────────────────────────────────

const isoDate = z.iso.date();
const isoDateTime = z.iso.datetime({ offset: true });

/** "2026-W49", exactly (the week key shared with the Reporting Hub). */
export const weekKeySchema = z.string().regex(/^\d{4}-W\d{2}$/, "Use the form 2026-W49.");

const logItem = z
  .object({
    ref: id,
    jobNumber: id,
    title: z.string().max(500),
    owner: z.string().max(200),
    status: z.enum(["OPEN", "ON_PAUSE", "CLOSED"]),
    raisedOn: isoDate,
    dueOn: isoDate.nullable(),
    /** Mitigation (risk) or next step (issue). */
    action: z.string().max(5000),
    closedOn: isoDate.nullable(),
  })
  .strict();

/**
 * One client's week: each project in a reported workstream (its weekly update as it stood, or
 * would stand at the close, and its % spend) and the client's risk and issue logs. Closed weeks
 * come from the frozen snapshots; the open week is worked out the same way from live data, with
 * submitted values only (drafts never count). Must stay identical to the Reporting Hub's copy.
 */
export const weekFeedSchema = z
  .object({
    version: z.literal(1),
    generatedAt: isoDateTime,
    week: weekKeySchema,
    client: z.object({ id, name: z.string().trim().min(1).max(200) }).strict(),
    state: z.enum(["OPEN", "CLOSED"]),
    closesAt: isoDateTime,
    projects: z.array(
      z
        .object({
          jobNumber: id,
          workstreamId: id,
          /** "Include in weekly report". */
          included: z.boolean(),
          /** A genuine submission was made during the week. */
          submittedThisWeek: z.boolean(),
          /** In the report but not submitted this week: the values are carried forward. */
          notUpdated: z.boolean(),
          update: z
            .object({
              status: z.enum(["IN_PROGRESS", "ON_HOLD", "COMPLETE"]),
              rag: z.enum(["GREEN", "AMBER", "RED"]),
              percentComplete: z.number().int().min(0).max(100),
              text: z.string().max(20000),
              submittedAt: isoDateTime.nullable(),
              /** The person's name in Weekly Project Health. */
              submittedBy: z.string().max(200).nullable(),
            })
            .strict()
            .nullable(),
          spend: z
            .object({
              /** Fraction: 0.25 = 25%; can exceed 1. Null unless status is VALUE. */
              percentSpent: z.number().min(0).nullable(),
              status: z.enum(["VALUE", "NO_BUDGET", "NO_TIMESHEET"]),
              /** Extract date of the upload it came from. */
              extractDate: isoDate.nullable(),
            })
            .strict(),
        })
        .strict()
    ),
    risks: z.array(logItem.extend({ level: z.enum(["HIGH", "MEDIUM", "LOW"]) }).strict()),
    issues: z.array(
      logItem.extend({ level: z.enum(["BLOCKER", "HIGH", "MEDIUM", "LOW"]) }).strict()
    ),
  })
  .strict();

export type WeekFeed = z.infer<typeof weekFeedSchema>;

// ── Pipeline exchanged with the Reporting Hub (decision log, 8 Dec 2026) ───────
//
// `rhPipelineSchema`: the Reporting Hub's pipeline for one of our clients, by our workstream
// ids; we show it read-only once `switchedOver` is true. `wphPipelineSchema`: our own
// opportunities, read once by the Reporting Hub to copy them before the switch. Must stay
// identical to the Reporting Hub's `src/types/pipeline-exchange.ts`.

const isoDateOnly = z.iso.date();
const opportunity = {
  likelihood: z.enum(["HIGH", "MEDIUM", "LOW"]),
  title: z.string().trim().min(1).max(1000),
  possibleStart: isoDateOnly.nullable(),
  addedOn: isoDateOnly,
  mapOwner: z.string().max(200),
  clientOwner: z.string().max(200),
  nextSteps: z.string().max(5000),
};

export const rhPipelineSchema = z
  .object({
    version: z.literal(1),
    generatedAt: z.iso.datetime({ offset: true }),
    wphClientId: id,
    /** The client's pipeline is kept in the Reporting Hub (wph:pipeline-import has run). */
    switchedOver: z.boolean(),
    /** Every linked WPH workstream, even with no opportunities. */
    workstreams: z.array(
      z
        .object({
          wphWorkstreamId: id,
          opportunities: z.array(
            z
              .object({
                id,
                ...opportunity,
                /** Whole US dollars; null when not set or not in USD. */
                estimatedValueUsd: z.number().int().min(0).nullable(),
              })
              .strict()
          ),
        })
        .strict()
    ),
  })
  .strict();

export const wphPipelineSchema = z
  .object({
    version: z.literal(1),
    generatedAt: z.iso.datetime({ offset: true }),
    client: z.object({ id, name: z.string().trim().min(1).max(200) }).strict(),
    /** WPH's own live opportunities (not ones it shows from the Reporting Hub). */
    opportunities: z.array(
      z
        .object({
          id,
          workstreamId: id,
          ...opportunity,
          /** Whole US dollars; null for older ones ("Not set"). */
          estimatedValue: z.number().int().min(0).nullable(),
        })
        .strict()
    ),
  })
  .strict();

export type RhPipeline = z.infer<typeof rhPipelineSchema>;
export type WphPipeline = z.infer<typeof wphPipelineSchema>;
