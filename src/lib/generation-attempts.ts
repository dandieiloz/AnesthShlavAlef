import "server-only";
import { db } from "@/lib/db";
import type { Choice, JobKind } from "@prisma/client";
import { getPublishConfidenceThreshold } from "@/lib/publish-threshold";
import {
  isWeak,
  qualityReasons,
  summarizeError,
  type AttemptLogEntry,
  type AttemptOutcome,
} from "@/lib/generation-attempts-shared";

/**
 * Append-only history of answer-generation attempts (GenerationAttempt), shown
 * in the queue (מרכז התור) so an admin sees why a question failed before
 * instead of regenerating it blind. Logging is best-effort: it never breaks
 * the job or the admin action that triggered it.
 */

export type { AttemptLogEntry, AttemptOutcome } from "@/lib/generation-attempts-shared";

type JobRef = { id: number; questionId: number; kind: JobKind; regenerationHint: string | null };

/** Log the outcome of a job run that finished (DONE) — reads what it produced. */
export async function logJobSuccess(job: JobRef): Promise<void> {
  try {
    const [question, candidate, threshold] = await Promise.all([
      db.question.findUnique({
        where: { id: job.questionId },
        select: {
          correctAnswer: true,
          acceptedAnswers: true,
          notInEdition: true,
          missingImage: true,
          geminiAnswer: true,
        },
      }),
      db.geminiAnswerCandidate.findFirst({ where: { questionId: job.questionId, jobId: job.id } }),
      getPublishConfidenceThreshold(),
    ]);
    if (!question) return;
    const out = candidate ?? question.geminiAnswer;
    if (!out) return;
    const outcome: AttemptOutcome = candidate ? "STAGED" : isWeak(out, threshold) ? "LOW_QUALITY" : "PUBLISHED";
    await db.generationAttempt.create({
      data: {
        questionId: job.questionId,
        jobId: job.id,
        kind: job.kind,
        outcome,
        reasons: qualityReasons(out, threshold, question),
        confidence: out.confidence,
        escalated: out.escalated,
        insufficientEvidence: out.insufficientEvidence,
        answer: out.correctAnswer,
        model: out.model,
        hint: job.regenerationHint,
      },
    });
  } catch (e) {
    console.warn(`[generation-attempts] failed to log job ${job.id}: ${(e as Error).message}`);
  }
}

export async function logJobFailure(job: JobRef, error: string): Promise<void> {
  try {
    await db.generationAttempt.create({
      data: {
        questionId: job.questionId,
        jobId: job.id,
        kind: job.kind,
        outcome: "FAILED",
        reasons: [summarizeError(error)],
        hint: job.regenerationHint,
      },
    });
  } catch (e) {
    console.warn(`[generation-attempts] failed to log failure of job ${job.id}: ${(e as Error).message}`);
  }
}

/** Log an admin's accept/discard of a staged candidate. */
export async function logCandidateDecision(
  candidates: Array<{
    questionId: number;
    jobId: number | null;
    confidence: number | null;
    escalated: boolean;
    insufficientEvidence: boolean;
    correctAnswer: Choice;
    model: string;
    generationHint: string | null;
  }>,
  outcome: "ACCEPTED" | "DISCARDED",
): Promise<void> {
  if (candidates.length === 0) return;
  try {
    await db.generationAttempt.createMany({
      data: candidates.map((c) => ({
        questionId: c.questionId,
        jobId: c.jobId,
        kind: "REGENERATE" as const,
        outcome,
        reasons: outcome === "DISCARDED" ? ["המועמד נדחה ע״י אדמין"] : ["המועמד אושר ע״י אדמין"],
        confidence: c.confidence,
        escalated: c.escalated,
        insufficientEvidence: c.insufficientEvidence,
        answer: c.correctAnswer,
        model: c.model,
        hint: c.generationHint,
      })),
    });
  } catch (e) {
    console.warn(`[generation-attempts] failed to log candidate decision: ${(e as Error).message}`);
  }
}

/** Attempt history for the given questions, newest first, keyed by question. */
export async function getAttemptLogs(
  questionIds: number[],
  perQuestion = 10,
): Promise<Map<number, AttemptLogEntry[]>> {
  const map = new Map<number, AttemptLogEntry[]>();
  if (questionIds.length === 0) return map;
  const rows = await db.generationAttempt.findMany({
    where: { questionId: { in: questionIds } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  for (const r of rows) {
    const list = map.get(r.questionId) ?? [];
    if (list.length >= perQuestion) continue;
    list.push({
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      kind: r.kind,
      outcome: r.outcome as AttemptOutcome,
      reasons: r.reasons,
      confidence: r.confidence,
      hint: r.hint,
    });
    map.set(r.questionId, list);
  }
  return map;
}
