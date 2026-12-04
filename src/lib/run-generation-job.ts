import "server-only";
import { db } from "@/lib/db";
import { generateExplanationForQuestion } from "@/lib/rag";
import { logJobFailure, logJobSuccess } from "@/lib/generation-attempts";

export type RunJobResult =
  /** staged: the output went to /admin/candidates (a regeneration, or an
   *  initial answer that disagreed with the official key) rather than live. */
  | { ok: true; jobId: number; status: "DONE"; staged: boolean }
  | { ok: false; jobId: number; status: "FAILED" | "NOT_CLAIMABLE"; error?: string };

/**
 * Run one answer-generation job: PENDING|FAILED → PROCESSING → DONE|FAILED.
 * Callers must authorize the admin first. The claim is a conditional update,
 * so concurrent callers (parallel queue workers, other admins) never run the
 * same job twice.
 */
export async function runGenerationJob(jobId: number): Promise<RunJobResult> {
  const claimed = await db.answerGenerationJob.updateMany({
    where: { id: jobId, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "PROCESSING", startedAt: new Date(), attempts: { increment: 1 } },
  });
  if (claimed.count === 0) {
    return { ok: false, jobId, status: "NOT_CLAIMABLE", error: "כבר בעיבוד או לא ניתן לבצע" };
  }

  const job = await db.answerGenerationJob.findUnique({ where: { id: jobId } });
  if (!job) return { ok: false, jobId, status: "NOT_CLAIMABLE", error: "Job not found" };

  // REGENERATE jobs stage their output as a GeminiAnswerCandidate; the live
  // GeminiAnswer is preserved until an admin accepts the candidate from
  // /admin/candidates. Wipe any prior candidate so the latest run wins.
  if (job.kind === "REGENERATE") {
    await db.geminiAnswerCandidate.deleteMany({ where: { questionId: job.questionId } });
  }

  try {
    await generateExplanationForQuestion(job.questionId, {
      hint: job.regenerationHint ?? undefined,
      mode: job.kind === "REGENERATE" ? "candidate" : "answer",
      jobId: job.id,
    });
    // An INITIAL run whose answer disagreed with the official key is staged as
    // a candidate by the pipeline; relabel the job as a regeneration so the
    // queue shows it as one (חילול מחדש).
    const staged =
      job.kind === "REGENERATE" ||
      (await db.geminiAnswerCandidate.count({ where: { questionId: job.questionId, jobId: job.id } })) > 0;
    await db.answerGenerationJob.update({
      where: { id: jobId },
      data: {
        status: "DONE",
        finishedAt: new Date(),
        lastError: null,
        ...(staged && job.kind === "INITIAL" ? { kind: "REGENERATE" as const } : {}),
      },
    });
    await logJobSuccess(job);
    return { ok: true, jobId, status: "DONE", staged };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db.answerGenerationJob.update({
      where: { id: jobId },
      data: { status: "FAILED", finishedAt: new Date(), lastError: msg },
    });
    await logJobFailure(job, msg);
    return { ok: false, jobId, status: "FAILED", error: msg };
  }
}
