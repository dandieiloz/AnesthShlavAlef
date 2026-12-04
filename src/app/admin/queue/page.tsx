import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import Link from "next/link";
import { QueueClient, type QueueJobRow, type UnansweredQuestion, type LowQualityQuestion } from "./QueueClient";
import type { JobStatus, Prisma } from "@prisma/client";
import { AdminNav } from "../AdminNav";
import { NotInEditionPanel, type NotInEditionQuestion } from "./NotInEditionPanel";
import { MissingImagePanel, type MissingImageQuestion } from "./MissingImagePanel";
import { getPublishConfidenceThreshold } from "@/lib/publish-threshold";
import { getAttemptLogs } from "@/lib/generation-attempts";

const STATUS_LABEL: Record<JobStatus, string> = {
  PENDING: "ממתין",
  PROCESSING: "בעיבוד",
  DONE: "הושלם",
  FAILED: "נכשל",
  CANCELLED: "בוטל",
};

const STATUS_CLASS: Record<JobStatus, string> = {
  PENDING: "bg-sky-100 dark:bg-sky-900/30 text-sky-800 dark:text-sky-300",
  PROCESSING: "bg-yellow-100 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-300",
  DONE: "bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300",
  FAILED: "bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-300",
  CANCELLED: "bg-muted text-muted-foreground",
};

export default async function QueuePage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  await requireAdmin();
  const { filter } = await searchParams;

  // Recover orphaned jobs: if the server process died mid-run (restart, request
  // timeout, closed tab) the job never leaves PROCESSING and can't be run,
  // cancelled or retried. A real run takes well under a minute, so anything
  // PROCESSING for longer than this is dead — flip it to FAILED so it's retryable.
  const STALE_PROCESSING_MS = 15 * 60 * 1000;
  await db.answerGenerationJob.updateMany({
    where: {
      status: "PROCESSING",
      OR: [
        { startedAt: { lt: new Date(Date.now() - STALE_PROCESSING_MS) } },
        { startedAt: null },
      ],
    },
    data: {
      status: "FAILED",
      finishedAt: new Date(),
      lastError: "העיבוד נקטע (השרת הופסק באמצע) — ניתן להפעיל שוב",
    },
  });

  const lowConfidenceThreshold = await getPublishConfidenceThreshold();
  const LOW_QUALITY_ANSWER: Prisma.GeminiAnswerWhereInput = {
    OR: [
      { escalated: true },
      { insufficientEvidence: true },
      { confidence: { lt: lowConfidenceThreshold } },
    ],
  };

  // Determine which statuses to show
  const isLowQualityTab = filter === "low-quality";
  const activeStatuses: JobStatus[] =
    filter === "done"
      ? ["DONE"]
      : filter === "cancelled"
      ? ["CANCELLED"]
      : filter === "all" || isLowQualityTab
      ? ["PENDING", "PROCESSING", "FAILED", "DONE", "CANCELLED"]
      : ["PENDING", "PROCESSING", "FAILED"];

  // Status counts
  const rawCounts = await db.answerGenerationJob.groupBy({
    by: ["status"],
    _count: { id: true },
  });
  const counts: Record<JobStatus, number> = {
    PENDING: 0,
    PROCESSING: 0,
    DONE: 0,
    FAILED: 0,
    CANCELLED: 0,
  };
  for (const row of rawCounts) counts[row.status] = row._count.id;

  // Active job list with question stem preview
  const jobs = await db.answerGenerationJob.findMany({
    where: {
      status: { in: activeStatuses },
      ...(isLowQualityTab
        ? { question: { geminiAnswer: { is: LOW_QUALITY_ANSWER } } }
        : {}),
    },
    orderBy: [{ queuedAt: "asc" }],
    include: {
      question: {
        select: {
          id: true,
          stem: true,
          source: true,
          geminiAnswer: { select: { id: true } },
          chapter: { select: { number: true, title: true } },
        },
      },
    },
  });

  // Sort by logical status priority (not alphabetical): PROCESSING first, then
  // PENDING, then FAILED, then DONE, then CANCELLED. Within a status, oldest first.
  const STATUS_PRIORITY: Record<JobStatus, number> = {
    PROCESSING: 0,
    PENDING: 1,
    FAILED: 2,
    DONE: 3,
    CANCELLED: 4,
  };
  jobs.sort((a, b) => {
    const d = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
    if (d !== 0) return d;
    return a.queuedAt.getTime() - b.queuedAt.getTime();
  });

  const rows: Omit<QueueJobRow, "history">[] = jobs.map((j) => ({
    id: j.id,
    questionId: j.question.id,
    stem: j.question.stem,
    source: j.question.source ?? null,
    chapterNumber: j.question.chapter.number,
    chapterTitle: j.question.chapter.title,
    hasAnswer: j.question.geminiAnswer !== null,
    status: j.status,
    kind: j.kind,
    attempts: j.attempts,
    lastError: j.lastError ?? null,
    queuedAt: j.queuedAt.toISOString(),
    startedAt: j.startedAt?.toISOString() ?? null,
    finishedAt: j.finishedAt?.toISOString() ?? null,
    regenerationHint: j.regenerationHint ?? null,
  }));

  // On the active tab only: find questions without an answer and without any open job
  const unansweredQuestions: Omit<UnansweredQuestion, "history">[] =
    !filter || filter === "active"
      ? (await db.question.findMany({
          where: {
            geminiAnswer: null,
            generationJobs: {
              none: { status: { in: ["PENDING", "PROCESSING", "FAILED"] } },
            },
          },
          select: {
            id: true,
            stem: true,
            source: true,
            chapter: { select: { number: true, title: true } },
          },
          orderBy: { id: "asc" },
        })).map((q) => ({
          id: q.id,
          stem: q.stem,
          source: q.source ?? null,
          chapterNumber: q.chapter.number,
          chapterTitle: q.chapter.title,
        }))
      : [];

  // On the active tab only: find questions whose existing answer is low-quality and have no open job
  const lowQualityQuestions: Omit<LowQualityQuestion, "history">[] =
    !filter || filter === "active"
      ? (await db.question.findMany({
          where: {
            geminiAnswer: { is: LOW_QUALITY_ANSWER },
            // Flagged as missing from the current edition: regenerating repeats
            // the same empty search, so they get their own panel instead.
            notInEdition: false,
            // A regeneration already staged for review lives in /admin/candidates;
            // listing it here too is what made the same questions keep coming back.
            geminiAnswerCandidate: null,
            generationJobs: {
              none: { status: { in: ["PENDING", "PROCESSING", "FAILED"] } },
            },
          },
          select: {
            id: true,
            stem: true,
            source: true,
            chapter: { select: { number: true, title: true } },
            geminiAnswer: {
              select: { confidence: true, escalated: true, insufficientEvidence: true, generationHint: true },
            },
          },
          orderBy: [{ geminiAnswer: { confidence: "asc" } }, { id: "asc" }],
          take: 200,
        })).map((q) => ({
          id: q.id,
          stem: q.stem,
          source: q.source ?? null,
          chapterNumber: q.chapter.number,
          chapterTitle: q.chapter.title,
          confidence: q.geminiAnswer?.confidence ?? null,
          escalated: q.geminiAnswer?.escalated ?? false,
          insufficientEvidence: q.geminiAnswer?.insufficientEvidence ?? false,
          lastHint: q.geminiAnswer?.generationHint ?? null,
        }))
      : [];

  // Questions whose regeneration is waiting for review (no longer repeated above).
  const pendingCandidateCount =
    !filter || filter === "active" ? await db.geminiAnswerCandidate.count() : 0;

  // Attempt history for every question on screen, so earlier failures are visible.
  const historyByQuestion = await getAttemptLogs([
    ...new Set([
      ...rows.map((r) => r.questionId),
      ...unansweredQuestions.map((q) => q.id),
      ...lowQualityQuestions.map((q) => q.id),
    ]),
  ]);
  const historyOf = (id: number) => historyByQuestion.get(id) ?? [];

  // On the active tab only: questions flagged as missing from the current
  // Miller edition that the admin hasn't disabled or dismissed yet.
  const notInEditionQuestions: NotInEditionQuestion[] =
    !filter || filter === "active"
      ? (await db.question.findMany({
          where: { notInEdition: true, disabled: false },
          select: {
            id: true,
            stem: true,
            source: true,
            notInEditionNote: true,
            notInEditionAt: true,
            chapter: { select: { number: true } },
          },
          orderBy: { notInEditionAt: "desc" },
        })).map((q) => ({
          id: q.id,
          stem: q.stem,
          source: q.source ?? null,
          chapterNumber: q.chapter.number,
          note: q.notInEditionNote ?? null,
          flaggedAt: q.notInEditionAt?.toISOString() ?? null,
        }))
      : [];

  // On the active tab only: questions that refer to a figure but have no image.
  // Disabled ones are listed too (after the active ones): an admin who finds
  // the image can upload it and re-enable the question.
  const missingImageQuestions: MissingImageQuestion[] =
    !filter || filter === "active"
      ? (await db.question.findMany({
          where: { missingImage: true, imageUrl: null, imageNotNeeded: false },
          select: { id: true, stem: true, source: true, disabled: true, chapter: { select: { number: true } } },
          orderBy: [{ disabled: "asc" }, { id: "asc" }],
        })).map((q) => ({
          id: q.id,
          stem: q.stem,
          source: q.source ?? null,
          chapterNumber: q.chapter.number,
          disabled: q.disabled,
        }))
      : [];

  return (
    <div className="space-y-6">
      <AdminNav />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">מרכז התור — חילול הסברים</h1>
        <Link
          href="/admin/new-question"
          className="rounded bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700"
        >
          + הוסף שאלות חדשות
        </Link>
      </div>

      {/* Status counters */}
      <div className="flex flex-wrap gap-2">
        {(["PENDING", "PROCESSING", "FAILED", "DONE", "CANCELLED"] as JobStatus[]).map((s) => (
          <span key={s} className={`rounded-full px-3 py-1 text-xs font-medium ${STATUS_CLASS[s]}`}>
            {STATUS_LABEL[s]}: {counts[s]}
          </span>
        ))}
        {(!filter || filter === "active") && unansweredQuestions.length > 0 && (
          <span className="rounded-full px-3 py-1 text-xs font-medium bg-orange-100 dark:bg-orange-900/30 text-orange-800 dark:text-orange-300">
            ללא הסבר (ללא משימה): {unansweredQuestions.length}
          </span>
        )}
        {(!filter || filter === "active") && lowQualityQuestions.length > 0 && (
          <span className="rounded-full px-3 py-1 text-xs font-medium bg-rose-100 dark:bg-rose-900/30 text-rose-800 dark:text-rose-300">
            איכות נמוכה: {lowQualityQuestions.length}
          </span>
        )}
        {notInEditionQuestions.length > 0 && (
          <span className="rounded-full px-3 py-1 text-xs font-medium bg-violet-100 dark:bg-violet-900/30 text-violet-800 dark:text-violet-300">
            לא במהדורה הנוכחית: {notInEditionQuestions.length}
          </span>
        )}
        {missingImageQuestions.length > 0 && (
          <span className="rounded-full px-3 py-1 text-xs font-medium bg-cyan-100 dark:bg-cyan-900/30 text-cyan-800 dark:text-cyan-300">
            איור חסר: {missingImageQuestions.length}
          </span>
        )}
      </div>

      {/* Filter tabs */}
      <div className="flex gap-2 text-sm border-b pb-2">
        {[
          { label: "פעיל (ממתין + נכשל)", value: undefined },
          { label: "הושלם", value: "done" },
          { label: "בוטל", value: "cancelled" },
          { label: "איכות נמוכה", value: "low-quality" },
          { label: "הכל", value: "all" },
        ].map(({ label, value }) => {
          const href = value ? `/admin/queue?filter=${value}` : "/admin/queue";
          const isActive = filter === value;
          return (
            <Link
              key={label}
              href={href}
              className={`px-3 py-1 rounded ${isActive ? "bg-primary text-primary-foreground" : "hover:bg-muted text-muted-foreground"}`}
            >
              {label}
            </Link>
          );
        })}
      </div>

      <MissingImagePanel questions={missingImageQuestions} />

      <NotInEditionPanel questions={notInEditionQuestions} />

      {pendingCandidateCount > 0 && (
        <div className="rounded border border-purple-300 bg-purple-50 px-4 py-2.5 text-sm text-purple-900 dark:border-purple-700 dark:bg-purple-950/30 dark:text-purple-200">
          {pendingCandidateCount} שאלות כבר חוללו מחדש וממתינות לבדיקה — הן לא מוצגות שוב ברשימת האיכות הנמוכה.{" "}
          <Link href="/admin/candidates" className="font-medium underline underline-offset-2">
            מעבר לבדיקת המועמדים →
          </Link>
        </div>
      )}

      <QueueClient
        rows={rows.map((r) => ({ ...r, history: historyOf(r.questionId) }))}
        unansweredQuestions={unansweredQuestions.map((q) => ({ ...q, history: historyOf(q.id) }))}
        lowQualityQuestions={lowQualityQuestions.map((q) => ({ ...q, history: historyOf(q.id) }))}
        confidenceThreshold={lowConfidenceThreshold}
      />
    </div>
  );
}
