-- DropIndex
DROP INDEX "weekly_mixes_enabled_idx";

-- AlterTable
ALTER TABLE "weekly_mixes" ADD COLUMN     "next_run_at" TIMESTAMP(3),
ADD COLUMN     "refresh_day" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "timezone" TEXT NOT NULL DEFAULT 'UTC';

-- CreateIndex
CREATE INDEX "weekly_mixes_enabled_next_run_at_idx" ON "weekly_mixes"("enabled", "next_run_at");
