"use server";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { runGenerationJob, type RunJobResult } from "@/lib/run-generation-job";
import { revalidatePath } from "next/cache";
import type { JobStatus } from "@prisma/client";
import {
  estimateJobCost,
  estimateBatchCost,
  ESCALATION_PROB,
  COST_CONFIRM_THRESHOLD,
  type BatchCostEstimate,
} from "@/lib/pricing";
import { hashQuestion } from "@/lib/rag/hash";

// ─── Types returned to the client ───────────────────────────────────────────

export type { RunJobResult } from "@/lib/run-generation-job";

export type EnqueueResult =
  | { ok: true; jobId: number }
  | { ok: false; error: string };

// ─── Run a single job (PENDING|FAILED → PROCESSING → DONE|FAILED) ───────────
// The queue page runs jobs in parallel through /api/admin/queue/run (Server
// Actions called from the client run one at a time); this action stays for
// single-job callers.

export async function runJobAction(jobId: number): Promise<RunJobResult> {
  await requireAdmin();
  const result = await runGenerationJob(jobId);
  if (result.status !== "NOT_CLAIMABLE") revalidatePath("/admin/queue");
  return result;
}

// ─── Cancel one or more jobs ─────────────────────────────────────────────────

export async function cancelJobsAction(jobIds: number[]): Promise<void> {
  await requireAdmin();
  await db.answerGenerationJob.updateMany({
    where: { id: { in: jobIds }, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "CANCELLED", finishedAt: new Date() },
  });
  revalidatePath("/admin/queue");
}

// ─── Retry (FAILED|CANCELLED → PENDING) ──────────────────────────────────────

export async function retryJobsAction(jobIds: number[]): Promise<void> {
  await requireAdmin();
  await db.answerGenerationJob.updateMany({
    where: { id: { in: jobIds }, status: { in: ["FAILED", "CANCELLED"] } },
    data: { status: "PENDING", lastError: null, startedAt: null, finishedAt: null },
  });
  revalidatePath("/admin/queue");
}

// ─── Enqueue initial job for a question that has no answer yet ────────────────

export async function enqueueInitialJobAction(
  questionId: number,
  hint?: string | null,
): Promise<EnqueueResult> {
  await requireAdmin();

  // Guard: only one open job per question
  const existing = await db.answerGenerationJob.findFirst({
    where: { questionId, status: { in: ["PENDING", "PROCESSING"] } },
  });
  if (existing) return { ok: false, error: "כבר יש משימה פתוחה לשאלה זו" };

  const job = await db.answerGenerationJob.create({
    data: { questionId, kind: "INITIAL", regenerationHint: sanitizeHint(hint) },
  });
  revalidatePath("/admin/queue");
  revalidatePath(`/history/${questionId}`);
  return { ok: true, jobId: job.id };
}

/** Bulk version of enqueueInitialJobAction — skips questions that already have an open job. */
export async function enqueueInitialBatchAction(
  questionIds: number[],
): Promise<{ enqueued: number; skipped: number }> {
  await requireAdmin();
  if (questionIds.length === 0) return { enqueued: 0, skipped: 0 };

  const existing = await db.answerGenerationJob.findMany({
    where: { questionId: { in: questionIds }, status: { in: ["PENDING", "PROCESSING"] } },
    select: { questionId: true },
  });
  const blocked = new Set(existing.map((e) => e.questionId));
  const toCreate = [...new Set(questionIds)].filter((id) => !blocked.has(id));

  if (toCreate.length > 0) {
    await db.answerGenerationJob.createMany({
      data: toCreate.map((questionId) => ({ questionId, kind: "INITIAL" as const })),
    });
  }
  revalidatePath("/admin/queue");
  return { enqueued: toCreate.length, skipped: blocked.size };
}

// ─── Enqueue a re-generation job ──────────────────────────────────────────────

const MAX_HINT_LENGTH = 2000;

function sanitizeHint(hint: string | undefined | null): string | null {
  if (!hint) return null;
  const trimmed = hint.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_HINT_LENGTH);
}

export async function enqueueRegenerationAction(
  questionId: number,
  hint?: string | null,
): Promise<EnqueueResult> {
  await requireAdmin();

  // Guard: only one open job per question
  const existing = await db.answerGenerationJob.findFirst({
    where: { questionId, status: { in: ["PENDING", "PROCESSING"] } },
  });
  if (existing) return { ok: false, error: "כבר יש משימה פתוחה לשאלה זו" };

  const job = await db.answerGenerationJob.create({
    data: { questionId, kind: "REGENERATE", regenerationHint: sanitizeHint(hint) },
  });
  revalidatePath("/admin/queue");
  revalidatePath(`/history/${questionId}`);
  return { ok: true, jobId: job.id };
}

/** Bulk-enqueue REGENERATE jobs for many questions. Skips any with an existing open job. */
export async function enqueueRegenerationBatchAction(
  questionIds: number[],
): Promise<{ enqueued: number; skipped: number }> {
  await requireAdmin();
  if (questionIds.length === 0) return { enqueued: 0, skipped: 0 };

  const existing = await db.answerGenerationJob.findMany({
    where: { questionId: { in: questionIds }, status: { in: ["PENDING", "PROCESSING"] } },
    select: { questionId: true },
  });
  const blocked = new Set(existing.map((e) => e.questionId));
  const toCreate = questionIds.filter((id) => !blocked.has(id));

  if (toCreate.length > 0) {
    // Carry forward each question's last hint (no per-row textarea in bulk mode):
    // "חילול מחדש עם הרמז האחרון, אלא אם צוין אחרת".
    const prevAnswers = await db.geminiAnswer.findMany({
      where: { questionId: { in: toCreate } },
      select: { questionId: true, generationHint: true },
    });
    const hintByQuestion = new Map(
      prevAnswers.map((a) => [a.questionId, sanitizeHint(a.generationHint)]),
    );
    await db.answerGenerationJob.createMany({
      data: toCreate.map((questionId) => ({
        questionId,
        kind: "REGENERATE" as const,
        regenerationHint: hintByQuestion.get(questionId) ?? null,
      })),
    });
  }
  revalidatePath("/admin/queue");
  return { enqueued: toCreate.length, skipped: blocked.size };
}

// ─── Delete DONE/CANCELLED jobs older than N days ─────────────────────────────

export async function cleanupDoneJobsAction(olderThanDays = 7): Promise<number> {
  await requireAdmin();
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
  // Catch both rows with finishedAt set and legacy rows that only have queuedAt
  const result = await db.answerGenerationJob.deleteMany({
    where: {
      status: { in: ["DONE", "CANCELLED"] },
      OR: [
        { finishedAt: { lt: cutoff } },
        { AND: [{ finishedAt: null }, { queuedAt: { lt: cutoff } }] },
      ],
    },
  });
  revalidatePath("/admin/queue");
  return result.count;
}

// ─── Status counts (used for badge + stats bar) ───────────────────────────────

export async function getQueueStatsAction(): Promise<Record<JobStatus, number>> {
  await requireAdmin();
  const counts = await db.answerGenerationJob.groupBy({
    by: ["status"],
    _count: { id: true },
  });
  const base: Record<JobStatus, number> = {
    PENDING: 0,
    PROCESSING: 0,
    DONE: 0,
    FAILED: 0,
    CANCELLED: 0,
  };
  for (const row of counts) base[row.status] = row._count.id;
  return base;
}

// ─── Cost estimation ──────────────────────────────────────────────────────────

export type CostEstimateResult = BatchCostEstimate & {
  /** Per-job breakdown (jobId, estimated USD, whether it was a cache hit). */
  jobs: Array<{ jobId: number; usd: number; cached: boolean }>;
  /** Spending threshold (USD) above which the UI should ask for confirmation. */
  confirmThreshold: number;
  /**
   * Average latency (ms) per job from the last 50 real non-cached RagRun records.
   * Used to pre-compute an estimated batch duration.
   * Falls back to 30 000 ms on fresh deployments with no history yet.
   */
  avgLatencyMs: number;
};

/**
 * Estimates the approximate Gemini API cost for running a set of PENDING/FAILED
 * jobs without actually calling any API. Performs only DB reads.
 * Returns $0 for any job whose question already has a QuestionQueryCache entry.
 */
export async function estimateJobsCostAction(
  jobIds: number[],
): Promise<CostEstimateResult> {
  await requireAdmin();

  // Average latency from last 50 non-cached runs — used for time estimation.
  const recentRuns = await db.ragRun.findMany({
    where: { cacheHit: false, latencyMs: { not: null } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { latencyMs: true },
  });
  const avgLatencyMs =
    recentRuns.length > 0
      ? recentRuns.reduce((sum, r) => sum + (r.latencyMs ?? 0), 0) / recentRuns.length
      : 30_000; // 30 s fallback for fresh deployments with no history

  const empty: CostEstimateResult = {
    totalUsd: 0,
    cachedCount: 0,
    jobCount: 0,
    escalationPct: Math.round(ESCALATION_PROB * 100),
    byStage: { embedHe: 0, translate: 0, embedEn: 0, rerank: 0, primaryGen: 0, escalation: 0 },
    jobs: [],
    confirmThreshold: COST_CONFIRM_THRESHOLD,
    avgLatencyMs,
  };

  if (jobIds.length === 0) return empty;

  const jobs = await db.answerGenerationJob.findMany({
    where: { id: { in: jobIds } },
    include: {
      question: {
        select: {
          id: true,
          stem: true,
          optionA: true,
          optionB: true,
          optionC: true,
          optionD: true,
          stemEn: true,
          correctAnswer: true,
        },
      },
    },
  });

  // Compute hashes for all questions so we can batch-check the cache.
  const hashes = jobs.map((j) =>
    hashQuestion({
      stem: j.question.stem,
      optionA: j.question.optionA,
      optionB: j.question.optionB,
      optionC: j.question.optionC,
      optionD: j.question.optionD,
    }),
  );

  const cachedRows = await db.questionQueryCache.findMany({
    where: { questionHash: { in: hashes } },
    select: { questionHash: true },
  });
  const cachedHashes = new Set(cachedRows.map((r) => r.questionHash));

  const jobEstimates = jobs.map((j, i) => {
    const cached = cachedHashes.has(hashes[i]);
    const estimate = estimateJobCost({
      stem: j.question.stem,
      optionA: j.question.optionA,
      optionB: j.question.optionB,
      optionC: j.question.optionC,
      optionD: j.question.optionD,
      hasStemEn: !!j.question.stemEn,
      cached,
      // Mirrors the cascade in src/lib/rag/answer.ts: Flash first only for keyed, un-hinted runs.
      flashFirst: !!j.question.correctAnswer && !j.regenerationHint,
    });
    return { jobId: j.id, estimate };
  });

  const batch = estimateBatchCost(jobEstimates);

  return {
    ...batch,
    jobs: jobEstimates.map(({ jobId, estimate }) => ({
      jobId,
      usd: estimate.totalUsd,
      cached: estimate.cached,
    })),
    confirmThreshold: COST_CONFIRM_THRESHOLD,
    avgLatencyMs,
  };
}

// ─── Questions whose topic is missing from the current Miller edition ────────
// Flagged by answer generation (Question.notInEdition). The admin either
// disables the question (hidden from learners) or dismisses the flag (the
// question stays; e.g. the topic is covered under different wording).

export async function disableNotInEditionAction(questionIds: number[]): Promise<number> {
  await requireAdmin();
  if (questionIds.length === 0) return 0;
  const { count } = await db.question.updateMany({
    where: { id: { in: questionIds }, notInEdition: true },
    data: { disabled: true },
  });
  revalidatePath("/admin/queue");
  return count;
}

export async function dismissNotInEditionAction(questionIds: number[]): Promise<number> {
  await requireAdmin();
  if (questionIds.length === 0) return 0;
  const { count } = await db.question.updateMany({
    where: { id: { in: questionIds } },
    data: { notInEdition: false, notInEditionNote: null, notInEditionAt: null },
  });
  revalidatePath("/admin/queue");
  for (const id of questionIds) revalidatePath(`/history/${id}`);
  return count;
}

// ─── Questions that refer to a figure they don't have ───────────────────────
// Flagged by scripts/flag-missing-images.ts and by answer generation
// (Question.missingImage). Uploading the image on the question page clears the
// flag; "no image needed" records the admin's call so it is never re-flagged.

export async function markImageNotNeededAction(questionIds: number[]): Promise<number> {
  await requireAdmin();
  if (questionIds.length === 0) return 0;
  const { count } = await db.question.updateMany({
    where: { id: { in: questionIds } },
    data: { missingImage: false, imageNotNeeded: true },
  });
  revalidatePath("/admin/queue");
  for (const id of questionIds) revalidatePath(`/history/${id}`);
  return count;
}

export async function disableMissingImageAction(questionIds: number[]): Promise<number> {
  await requireAdmin();
  if (questionIds.length === 0) return 0;
  const { count } = await db.question.updateMany({
    where: { id: { in: questionIds }, missingImage: true },
    data: { disabled: true },
  });
  revalidatePath("/admin/queue");
  return count;
}
