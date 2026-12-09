-- Model connections get a member-wide priority order, and a bot can pin one connection.
-- Additive: a defaulted column, a nullable column and indexes; the previous release ignores them.
ALTER TABLE "user_model_credentials" ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 0;

-- Backfill the order runs used until now: the connection whose own model was saved most
-- recently first, then the most recently changed connection.
UPDATE "user_model_credentials" AS c
SET "priority" = ranked."rank"
FROM (
    SELECT c2."id",
           (ROW_NUMBER() OVER (
               PARTITION BY c2."userId"
               ORDER BY p."updatedAt" DESC NULLS LAST, c2."updatedAt" DESC, c2."createdAt" DESC, c2."id" DESC
           ) - 1)::INTEGER AS "rank"
    FROM "user_model_credentials" AS c2
    LEFT JOIN "user_model_preferences" AS p
      ON p."credentialId" = c2."id" AND p."userId" = c2."userId"
) AS ranked
WHERE ranked."id" = c."id";

CREATE INDEX "user_model_credentials_userId_priority_idx" ON "user_model_credentials"("userId", "priority");

ALTER TABLE "bots" ADD COLUMN "modelCredentialId" TEXT;
ALTER TABLE "bots" ADD CONSTRAINT "bots_modelCredentialId_fkey"
    FOREIGN KEY ("modelCredentialId") REFERENCES "user_model_credentials"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "bots_modelCredentialId_idx" ON "bots"("modelCredentialId");
