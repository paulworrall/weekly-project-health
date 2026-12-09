-- A copy of a Reporting Hub opportunity archived at a switch-back must not block the same
-- opportunity being copied again (9 Dec 2026): externalId is unique among live rows only.
-- DropIndex
DROP INDEX "PipelineOpportunity_externalId_key";


-- RAW SQL: one live copy of each Reporting Hub opportunity.
CREATE UNIQUE INDEX "PipelineOpportunity_externalId_active_key"
  ON "PipelineOpportunity"("externalId") WHERE "archivedAt" IS NULL AND "externalId" IS NOT NULL;
