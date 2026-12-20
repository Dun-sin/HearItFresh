-- AlterTable
ALTER TABLE "Song" ADD COLUMN     "genres" TEXT[];

-- CreateIndex
CREATE INDEX "Song_genres_idx" ON "Song" USING GIN ("genres");
