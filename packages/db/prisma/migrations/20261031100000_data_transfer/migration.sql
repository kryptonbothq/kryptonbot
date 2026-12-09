-- Additive: Settings > Export & import. The previous release never reads these tables.
CREATE TABLE "data_transfer_jobs" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "contextSpaceId" TEXT NOT NULL,
    "spaceId" TEXT,
    "scope" JSONB NOT NULL DEFAULT '{}',
    "options" JSONB NOT NULL DEFAULT '{}',
    "incremental" JSONB,
    "parentJobId" TEXT,
    "sourceInstanceId" TEXT,
    "fileName" TEXT,
    "archiveKey" TEXT,
    "archiveBytes" BIGINT,
    "archiveSha256" TEXT,
    "manifest" JSONB,
    "preview" JSONB,
    "progress" JSONB NOT NULL DEFAULT '{}',
    "totals" JSONB NOT NULL DEFAULT '{}',
    "error" JSONB,
    "idempotencyKey" TEXT NOT NULL,
    "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "extended" BOOLEAN NOT NULL DEFAULT false,
    "heartbeatAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "data_transfer_jobs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "data_transfer_jobs_userId_idempotencyKey_key" ON "data_transfer_jobs"("userId", "idempotencyKey");
CREATE INDEX "data_transfer_jobs_userId_createdAt_idx" ON "data_transfer_jobs"("userId", "createdAt" DESC);
CREATE INDEX "data_transfer_jobs_status_heartbeatAt_idx" ON "data_transfer_jobs"("status", "heartbeatAt");
CREATE INDEX "data_transfer_jobs_expiresAt_idx" ON "data_transfer_jobs"("expiresAt");
ALTER TABLE "data_transfer_jobs" ADD CONSTRAINT "data_transfer_jobs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "data_transfer_items" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "sid" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "reason" TEXT,
    "targetId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "data_transfer_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "data_transfer_items_jobId_entity_sid_key" ON "data_transfer_items"("jobId", "entity", "sid");
CREATE INDEX "data_transfer_items_jobId_outcome_idx" ON "data_transfer_items"("jobId", "outcome");
ALTER TABLE "data_transfer_items" ADD CONSTRAINT "data_transfer_items_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "data_transfer_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "data_transfer_mappings" (
    "spaceId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "sid" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "sourceUpdatedAt" TIMESTAMP(3),
    "contentHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "data_transfer_mappings_pkey" PRIMARY KEY ("spaceId", "entity", "sid")
);
CREATE INDEX "data_transfer_mappings_spaceId_entity_targetId_idx" ON "data_transfer_mappings"("spaceId", "entity", "targetId");
ALTER TABLE "data_transfer_mappings" ADD CONSTRAINT "data_transfer_mappings_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "data_transfer_instance" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "instanceId" TEXT NOT NULL,
    CONSTRAINT "data_transfer_instance_pkey" PRIMARY KEY ("id")
);

-- Jobs and items belong to one user (same policies as user_model_credentials); mappings to a Space.
ALTER TABLE "data_transfer_jobs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY data_transfer_jobs_tenant ON "data_transfer_jobs"
  USING ("userId" = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY data_transfer_jobs_system ON "data_transfer_jobs"
  USING (current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "data_transfer_items" ENABLE ROW LEVEL SECURITY;
CREATE POLICY data_transfer_items_tenant ON "data_transfer_items"
  USING ("userId" = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY data_transfer_items_system ON "data_transfer_items"
  USING (current_setting('app.rls_bypass', true) = 'on');

ALTER TABLE "data_transfer_mappings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY data_transfer_mappings_tenant ON "data_transfer_mappings"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY data_transfer_mappings_system ON "data_transfer_mappings"
  USING (current_setting('app.rls_bypass', true) = 'on');
