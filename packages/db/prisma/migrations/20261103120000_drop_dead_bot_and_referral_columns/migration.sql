-- deferred
-- Krypton fork: deferred because the running Krypton release still reads bots.title and
-- bots.selfUpdateInstructions; this applies on the deploy after the one that stops reading them.
ALTER TABLE "bots" DROP COLUMN "title";
ALTER TABLE "bots" DROP COLUMN "selfUpdateInstructions";

ALTER TABLE "referrals" DROP COLUMN "rewardKind";
ALTER TABLE "referrals" DROP COLUMN "declinedAt";
