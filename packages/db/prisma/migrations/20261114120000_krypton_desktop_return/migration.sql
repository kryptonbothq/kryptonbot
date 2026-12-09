-- Krypton fork: one-time browser-to-desktop sign-in codes. Additive only; only code hashes are stored.
CREATE TABLE "krypton_desktop_returns" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "challenge" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "consumedIp" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "krypton_desktop_returns_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "krypton_desktop_returns_codeHash_key" ON "krypton_desktop_returns"("codeHash");
CREATE INDEX "krypton_desktop_returns_userId_createdAt_idx" ON "krypton_desktop_returns"("userId", "createdAt");

-- Rows are the audit trail: the runtime role may read, add and mark them used, never delete them.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'krypton_app') THEN
    GRANT SELECT, INSERT, UPDATE ON "krypton_desktop_returns" TO krypton_app;
    REVOKE DELETE, TRUNCATE ON "krypton_desktop_returns" FROM krypton_app;
  END IF;
END $$;
