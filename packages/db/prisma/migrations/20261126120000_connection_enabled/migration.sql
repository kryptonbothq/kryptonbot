-- Additive only. A member can switch a model connection off without removing it; every existing
-- connection stays on.
ALTER TABLE "user_model_credentials" ADD COLUMN "enabled" BOOLEAN NOT NULL DEFAULT true;
