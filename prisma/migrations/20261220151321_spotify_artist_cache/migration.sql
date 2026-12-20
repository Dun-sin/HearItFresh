-- CreateTable
CREATE TABLE "spotify_artists" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "followers" INTEGER NOT NULL,
    "resolved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releases" JSONB,
    "releases_fetched_at" TIMESTAMP(3),

    CONSTRAINT "spotify_artists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "spotify_artist_names" (
    "name_key" TEXT NOT NULL,
    "artist_id" TEXT NOT NULL,

    CONSTRAINT "spotify_artist_names_pkey" PRIMARY KEY ("name_key")
);

-- CreateIndex
CREATE INDEX "spotify_artist_names_artist_id_idx" ON "spotify_artist_names"("artist_id");

-- AddForeignKey
ALTER TABLE "spotify_artist_names" ADD CONSTRAINT "spotify_artist_names_artist_id_fkey" FOREIGN KEY ("artist_id") REFERENCES "spotify_artists"("id") ON DELETE CASCADE ON UPDATE CASCADE;
