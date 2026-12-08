-- AlterTable
ALTER TABLE "Song"
  ADD COLUMN "isrc" TEXT,
  ADD COLUMN "clapEmbedding" vector(512),
  ADD COLUMN "mertEmbedding" vector(768),
  ADD COLUMN "audioIntensity" JSONB,
  ADD COLUMN "audioEmbeddingVersion" INTEGER;
