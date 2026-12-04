-- AlterTable
ALTER TABLE "Question" ADD COLUMN "missingImage" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "imageNotNeeded" BOOLEAN NOT NULL DEFAULT false;
