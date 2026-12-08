/**
 * Showing the Reporting Hub's pipeline here read-only (decision log, 8 Dec 2026). Pure: works out
 * what the sync (src/server/pipeline-sync.ts) changes for one client.
 *
 * - Until the client has switched over in the Reporting Hub, nothing changes: we keep our own.
 * - Once switched, each linked workstream is marked "kept in the Reporting Hub": its copies are
 *   created, updated or archived to match, and our own opportunities there are archived (the
 *   Reporting Hub copied them before switching). Workstreams that aren't linked keep ours.
 * - Copies in a workstream that is no longer linked are archived and the mark comes off.
 */
import type { Likelihood } from "@/types/domain";
import type { RhPipeline } from "@/types/integration";

export interface StoredOpportunity {
  id: string;
  workstreamId: string;
  source: string;
  externalId: string | null;
  likelihood: string;
  title: string;
  estimatedValue: number | null;
  possibleStart: string | null;
  addedOn: string;
  mapOwner: string;
  clientOwner: string;
  nextSteps: string;
}

export interface CopyFields {
  workstreamId: string;
  likelihood: Likelihood;
  title: string;
  estimatedValue: number | null;
  possibleStart: string | null;
  addedOn: string;
  mapOwner: string;
  clientOwner: string;
  nextSteps: string;
}

export interface PipelineSyncPlan {
  switchedOver: boolean;
  markOn: string[];
  markOff: string[];
  create: (CopyFields & { externalId: string })[];
  update: { id: string; fields: CopyFields }[];
  /** Copies gone from the Reporting Hub, or in workstreams no longer linked. */
  archiveCopies: StoredOpportunity[];
  /** Our own opportunities in switched workstreams. */
  archiveOriginals: StoredOpportunity[];
}

const FIELDS: (keyof CopyFields)[] = [
  "workstreamId",
  "likelihood",
  "title",
  "estimatedValue",
  "possibleStart",
  "addedOn",
  "mapOwner",
  "clientOwner",
  "nextSteps",
];

export function planPipelineSync(input: {
  rh: RhPipeline;
  /** The client's workstreams and whether each is marked now. */
  workstreams: { id: string; pipelineFromReportingHub: boolean }[];
  /** The client's live opportunities, ours and copies. */
  opportunities: StoredOpportunity[];
}): PipelineSyncPlan {
  const plan: PipelineSyncPlan = {
    switchedOver: input.rh.switchedOver,
    markOn: [],
    markOff: [],
    create: [],
    update: [],
    archiveCopies: [],
    archiveOriginals: [],
  };
  if (!input.rh.switchedOver) return plan;

  const known = new Set(input.workstreams.map((w) => w.id));
  const linked = new Set(
    input.rh.workstreams.map((w) => w.wphWorkstreamId).filter((id) => known.has(id))
  );
  for (const w of input.workstreams) {
    if (linked.has(w.id) && !w.pipelineFromReportingHub) plan.markOn.push(w.id);
    if (!linked.has(w.id) && w.pipelineFromReportingHub) plan.markOff.push(w.id);
  }

  const copies = new Map(
    input.opportunities
      .filter((o) => o.source !== "WPH" && o.externalId)
      .map((o) => [o.externalId!, o])
  );
  const wanted = new Set<string>();
  for (const w of input.rh.workstreams) {
    if (!linked.has(w.wphWorkstreamId)) continue;
    for (const o of w.opportunities) {
      wanted.add(o.id);
      const fields: CopyFields = {
        workstreamId: w.wphWorkstreamId,
        likelihood: o.likelihood,
        title: o.title,
        estimatedValue: o.estimatedValueUsd,
        possibleStart: o.possibleStart,
        addedOn: o.addedOn,
        mapOwner: o.mapOwner,
        clientOwner: o.clientOwner,
        nextSteps: o.nextSteps,
      };
      const stored = copies.get(o.id);
      if (!stored) plan.create.push({ ...fields, externalId: o.id });
      else if (FIELDS.some((f) => (stored[f] ?? null) !== (fields[f] ?? null)))
        plan.update.push({ id: stored.id, fields });
    }
  }
  plan.archiveCopies = [...copies.values()].filter((c) => !wanted.has(c.externalId!));
  plan.archiveOriginals = input.opportunities.filter(
    (o) => o.source === "WPH" && linked.has(o.workstreamId)
  );
  return plan;
}

/** Nothing to change. */
export const planIsEmpty = (p: PipelineSyncPlan) =>
  !p.markOn.length &&
  !p.markOff.length &&
  !p.create.length &&
  !p.update.length &&
  !p.archiveCopies.length &&
  !p.archiveOriginals.length;
