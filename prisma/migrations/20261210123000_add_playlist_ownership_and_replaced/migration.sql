-- AlterTable
ALTER TABLE "generated_playlists"
ADD COLUMN "owned_by_user" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "replaced_at" TIMESTAMP(3);
