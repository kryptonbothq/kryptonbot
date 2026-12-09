-- Additive: which of the member's model connections served a run and each model call.
ALTER TABLE "runs" ADD COLUMN "modelCredentialId" TEXT;
ALTER TABLE "usage_records" ADD COLUMN "modelCredentialId" TEXT;
