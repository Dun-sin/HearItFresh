-- CreateTable
CREATE TABLE "weekly_mixes" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "options_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "options" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "paused_reason" TEXT,
    "consecutive_skips" INTEGER NOT NULL DEFAULT 0,
    "playlist_id" TEXT,
    "playlist_link" TEXT,
    "last_track_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "last_seed_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "last_run_at" TIMESTAMP(3),
    "last_skipped_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "weekly_mixes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "weekly_mixes_user_id_options_key_key" ON "weekly_mixes"("user_id", "options_key");

-- CreateIndex
CREATE INDEX "weekly_mixes_user_id_idx" ON "weekly_mixes"("user_id");

-- CreateIndex
CREATE INDEX "weekly_mixes_enabled_idx" ON "weekly_mixes"("enabled");

-- AddForeignKey
ALTER TABLE "weekly_mixes" ADD CONSTRAINT "weekly_mixes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;
