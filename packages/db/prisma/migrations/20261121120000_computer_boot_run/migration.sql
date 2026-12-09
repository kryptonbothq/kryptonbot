-- The run that stamped a computer's "booting" claim, so a boot whose worker died can be reclaimed.
ALTER TABLE "computers" ADD COLUMN "bootRunId" TEXT;
