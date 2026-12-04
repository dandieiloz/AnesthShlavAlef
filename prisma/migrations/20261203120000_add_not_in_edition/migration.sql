-- AlterTable
ALTER TABLE "Question" ADD COLUMN "notInEdition" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "notInEditionNote" TEXT,
ADD COLUMN "notInEditionAt" TIMESTAMP(3);
