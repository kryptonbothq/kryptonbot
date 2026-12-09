-- Logs: how long a call took and why it stopped; nullable, so the previous release is unaffected.
ALTER TABLE "usage_records" ADD COLUMN "latencyMs" INTEGER, ADD COLUMN "finishReason" TEXT;
