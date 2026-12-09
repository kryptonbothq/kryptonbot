-- Krypton fork: the account's "Sleep when idle" choice for its computers. Additive only; no row
-- means the default (sleep on, or the deployment's rule). Keyed by organization, no relations.
CREATE TABLE "krypton_computer_settings" (
    "organizationId" TEXT NOT NULL,
    "sleepWhenIdle" BOOLEAN NOT NULL,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "krypton_computer_settings_pkey" PRIMARY KEY ("organizationId")
);

-- The runtime role gets row access only (no TRUNCATE, no DDL), like the other Krypton tables.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'krypton_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "krypton_computer_settings" TO krypton_app;
    REVOKE TRUNCATE ON "krypton_computer_settings" FROM krypton_app;
  END IF;
END $$;
