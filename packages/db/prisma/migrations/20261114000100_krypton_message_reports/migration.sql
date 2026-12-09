-- Krypton fork: reports of bot replies from the message menu. Additive only, no foreign keys.
-- Ids, reason and the reporter's short note; never the reply's text. Idempotent, so a database
-- that already has the table from the hosted edition's earlier migration is left as it is.
CREATE TABLE IF NOT EXISTS "krypton_message_reports" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "botId" TEXT,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "krypton_message_reports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "krypton_message_reports_reason_check" CHECK ("reason" IN ('harmful', 'inaccurate', 'other')),
    CONSTRAINT "krypton_message_reports_note_check" CHECK ("note" IS NULL OR char_length("note") <= 500)
);
CREATE UNIQUE INDEX IF NOT EXISTS "krypton_message_reports_user_message_key" ON "krypton_message_reports"("userId", "messageId");
CREATE INDEX IF NOT EXISTS "krypton_message_reports_created_idx" ON "krypton_message_reports"("createdAt");

-- The runtime role gets row access only (no TRUNCATE, no DDL), like the other tables.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'krypton_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "krypton_message_reports" TO krypton_app;
    REVOKE TRUNCATE ON "krypton_message_reports" FROM krypton_app;
  END IF;
END $$;
