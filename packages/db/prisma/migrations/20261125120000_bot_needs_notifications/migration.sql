-- Krypton fork: additive. The previous release never reads these columns; every switch starts on,
-- which is what bots did before (a waiting bot always alerted, replies followed notifyOnFinish).
ALTER TABLE "bots" ADD COLUMN "notifyOnNeeds" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "user" ADD COLUMN "notifyBotReplies" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "user" ADD COLUMN "notifyBotNeeds" BOOLEAN NOT NULL DEFAULT true;
