-- CreateTable
CREATE TABLE "GenerationAttempt" (
    "id" SERIAL NOT NULL,
    "questionId" INTEGER NOT NULL,
    "jobId" INTEGER,
    "kind" "JobKind" NOT NULL,
    "outcome" TEXT NOT NULL,
    "reasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "confidence" DOUBLE PRECISION,
    "escalated" BOOLEAN NOT NULL DEFAULT false,
    "insufficientEvidence" BOOLEAN NOT NULL DEFAULT false,
    "answer" "Choice",
    "model" TEXT,
    "hint" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GenerationAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GenerationAttempt_questionId_createdAt_idx" ON "GenerationAttempt"("questionId", "createdAt");

-- AddForeignKey
ALTER TABLE "GenerationAttempt" ADD CONSTRAINT "GenerationAttempt_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationAttempt" ADD CONSTRAINT "GenerationAttempt_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "AnswerGenerationJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;

