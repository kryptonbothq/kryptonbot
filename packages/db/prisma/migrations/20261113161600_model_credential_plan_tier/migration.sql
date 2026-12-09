-- Krypton fork: additive only. A subscription sign-in's plan ("Max 20x", "Plus"), non-secret, so
-- Providers can show it. NULL until the usage poll reads it; existing rows need no backfill.
ALTER TABLE "user_model_credentials" ADD COLUMN "planTier" TEXT;
