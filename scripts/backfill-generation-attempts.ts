/**
 * One-off backfill of GenerationAttempt from data that existed before attempts
 * were logged, so the queue (מרכז התור) shows history for questions that were
 * already tried:
 *   - FAILED jobs           → FAILED, with the (summarized) lastError
 *   - DONE job + candidate  → STAGED, with the candidate's quality reasons
 *   - latest DONE job       → LOW_QUALITY / PUBLISHED from the live answer
 *   - older DONE jobs       → LEGACY (the run happened; its result was not kept)
 *   - CANCELLED jobs are skipped (they never ran).
 * Idempotent: jobs that already have an attempt row are skipped.
 *
 *   npx tsx scripts/backfill-generation-attempts.ts          # dry run
 *   npx tsx scripts/backfill-generation-attempts.ts --apply
 */
import "dotenv/config";
import { PrismaClient, type Prisma } from "@prisma/client";
import { isWeak, qualityReasons, summarizeError } from "../src/lib/generation-attempts-shared";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");

async function main() {
  const thresholdRow = await prisma.siteContent.findUnique({ where: { key: "publishConfidenceThreshold" } });
  const threshold = thresholdRow ? Number(thresholdRow.value) || 0.7 : 0.7;

  const logged = new Set(
    (await prisma.generationAttempt.findMany({ where: { jobId: { not: null } }, select: { jobId: true } })).map(
      (a) => a.jobId!,
    ),
  );

  const jobs = await prisma.answerGenerationJob.findMany({
    where: { status: { in: ["FAILED", "DONE"] } },
    orderBy: [{ questionId: "asc" }, { queuedAt: "asc" }],
    include: {
      candidate: true,
      question: {
        select: {
          correctAnswer: true,
          acceptedAnswers: true,
          notInEdition: true,
          missingImage: true,
          geminiAnswer: true,
        },
      },
    },
  });

  // Latest DONE job per question: the only one the live answer can be attributed to.
  const latestDone = new Map<number, number>();
  for (const j of jobs) if (j.status === "DONE") latestDone.set(j.questionId, j.id);

  const data: Prisma.GenerationAttemptCreateManyInput[] = [];
  const tally: Record<string, number> = {};
  for (const j of jobs) {
    if (logged.has(j.id)) continue;
    const at = j.finishedAt ?? j.startedAt ?? j.queuedAt;
    const base = { questionId: j.questionId, jobId: j.id, kind: j.kind, hint: j.regenerationHint, createdAt: at };
    let row: Prisma.GenerationAttemptCreateManyInput;
    if (j.status === "FAILED") {
      row = { ...base, outcome: "FAILED", reasons: [summarizeError(j.lastError ?? "שגיאה לא ידועה")] };
    } else {
      const out = j.candidate ?? (latestDone.get(j.questionId) === j.id ? j.question.geminiAnswer : null);
      if (out) {
        row = {
          ...base,
          outcome: j.candidate ? "STAGED" : isWeak(out, threshold) ? "LOW_QUALITY" : "PUBLISHED",
          reasons: qualityReasons(out, threshold, j.question),
          confidence: out.confidence,
          escalated: out.escalated,
          insufficientEvidence: out.insufficientEvidence,
          answer: out.correctAnswer,
          model: out.model,
        };
      } else {
        row = { ...base, outcome: "LEGACY", reasons: [] };
      }
    }
    tally[row.outcome as string] = (tally[row.outcome as string] ?? 0) + 1;
    data.push(row);
  }

  console.log(`threshold ${threshold}; ${data.length} attempts to backfill:`, tally);
  if (!APPLY) {
    console.log("dry run — pass --apply to write");
    return;
  }
  for (let i = 0; i < data.length; i += 500) {
    await prisma.generationAttempt.createMany({ data: data.slice(i, i + 500) });
  }
  console.log("done");
}

main().finally(() => prisma.$disconnect());
