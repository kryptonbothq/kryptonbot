-- A person who answers a background run's card waits for it, so it goes before other background work.
ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "personAnsweredAt" TIMESTAMP(3);
