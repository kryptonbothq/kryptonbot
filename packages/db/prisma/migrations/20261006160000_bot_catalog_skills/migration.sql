-- Krypton fork, October 2026: per-bot attachments of bundled catalog skills (additive).
-- CreateTable
CREATE TABLE "bot_catalog_skills" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bot_catalog_skills_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bot_catalog_skills_spaceId_userId_botId_idx" ON "bot_catalog_skills"("spaceId", "userId", "botId");

-- CreateIndex
CREATE UNIQUE INDEX "bot_catalog_skills_botId_slug_key" ON "bot_catalog_skills"("botId", "slug");

-- AddForeignKey
ALTER TABLE "bot_catalog_skills" ADD CONSTRAINT "bot_catalog_skills_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bot_catalog_skills" ADD CONSTRAINT "bot_catalog_skills_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

