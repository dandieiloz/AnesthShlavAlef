"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ArrowRight,
  BarChart2,
  Bookmark,
  BookmarkCheck,
  Check,
  CheckCircle2,
  ClipboardList,
  Flame,
  HelpCircle,
  Keyboard,
  ListChecks,
  Loader2,
  MoreVertical,
  RotateCcw,
  X,
  XCircle,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { QuizResultSummary, groupResultsByChapter } from "@/components/quizzes/QuizResultSummary";
import { UNSURE_STORAGE_PREFIX } from "./review/ReviewFilterBar";
import { AnswerExplanation } from "@/components/AnswerExplanation";
import { ReportAnswerForm } from "@/components/ReportAnswerForm";
import { QuestionImage } from "@/components/QuestionImage";
import { QuestionVideo } from "@/components/QuestionVideo";
import {
  loadQuizBatchAction,
  recordAttemptAction,
  submitFullQuizAction,
  toggleBookmarkValueAction,
  loadFullQuizProgressAction,
  loadQuestionAttemptAction,
  getAnswerDistributionAction,
} from "@/app/(user)/actions";
import { getDictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/locale";
import type { AnswerDistributionData } from "@/components/AnswerDistribution";
import type { Choice, QuestionPayload } from "./quiz-session";
import { textDir } from "@/lib/text-dir";
import { QuestionStem } from "@/components/QuestionStem";

const HEBREW_LETTERS = ["א", "ב", "ג", "ד"];
const OPTION_KEYS = ["A", "B", "C", "D"] as const;
const REFILL_THRESHOLD = 2;
const MODE_STORAGE_KEY = "quizAnswerMode";
// Per-quiz localStorage key for the in-progress full-mode draft snapshot.
// Full mode buffers answers client-side until final submit, so without this a
// navigation / refresh / browser-back would silently discard every answered
// question. Immediate mode records each attempt server-side and needs no snapshot.
const SESSION_STORAGE_PREFIX = "quizFullSession:";
const SESSION_SNAPSHOT_VERSION = 2;
type AnswerMode = "immediate" | "full";

type FullSessionSnapshot = {
  v: number;
  queue: QuestionPayload[];
  past: { question: QuestionPayload; chosen: Choice | null }[];
  draftAnswers: [number, Choice][];
  unsureIds: number[];
  eliminated: [number, Choice[]][];
  answered: number;
  correct: number;
  hasMore: boolean;
};

type Props = {
  quizId: number;
  quizName: string;
  contentLocale: "he" | "en";
  uiLocale: Locale;
  totalQ: number;
  initialAnswered: number;
  initialCorrect: number;
  initialBatch: QuestionPayload[];
  initialHasMore: boolean;
  // Previously-answered questions (DB-backed), ordered by answer time. Seeds
  // the back-stack so "previous question" works after resuming a quiz.
  initialPast: { question: QuestionPayload; chosen: Choice }[];
};

export function QuizRunner(props: Props) {
  const dict = getDictionary(props.uiLocale);
  const t = dict.quiz;
  const common = dict.common;
  const router = useRouter();

  const [queue, setQueue] = useState<QuestionPayload[]>(props.initialBatch);
  const [hasMore, setHasMore] = useState(props.initialHasMore);
  const [answered, setAnswered] = useState(props.initialAnswered);
  const [correct, setCorrect] = useState(props.initialCorrect);

  const [chosen, setChosen] = useState<Choice | null>(null);
  const [revealed, setRevealed] = useState(false);
  // Per-question answer distribution (A/B/C/D attempt counts), loaded lazily
  // once a question's answer is revealed. Keyed by questionId so revisiting a
  // past question reuses the cached tally instead of refetching.
  const [distributions, setDistributions] = useState<Map<number, AnswerDistributionData>>(
    () => new Map(),
  );
  // Identity guard: the question id whose answer was just revealed via
  // submit. Live-question reveal is gated on this matching the current
  // question's id, so any stale `revealed=true` from a prior live question
  // cannot leak the correct answer after navigation.
  const [revealedQuestionId, setRevealedQuestionId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [mode, setMode] = useState<AnswerMode>("immediate");
  // Stack of previously-visited questions. `chosen` is null when the user
  // skipped the question (no Attempt recorded). The "previous question" button
  // walks both answered and skipped entries.
  const [past, setPast] = useState<{ question: QuestionPayload; chosen: Choice | null }[]>([]);
  // -1 = viewing the live (current) question; otherwise index into `past`.
  const [viewingIndex, setViewingIndex] = useState<number>(-1);
  // Gates the pre-finish summary: once the user opts to "finish anyway" we
  // fall through to the existing finished screen even with skipped questions.
  const [finishConfirmed, setFinishConfirmed] = useState(false);
  // Per-question set of options the user has eliminated (struck-through, not
  // selectable). Cleared per question on successful submit; preserved across
  // skip/back navigation otherwise.
  const [eliminated, setEliminated] = useState<Record<number, Choice[]>>({});
  // Session-only set of question ids the user marked "unsure". Survives the
  // quiz session but is not persisted to the DB.
  const [unsureIds, setUnsureIds] = useState<Set<number>>(() => new Set());
  // Full-mode draft buffer: answers chosen during the run but NOT yet
  // recorded server-side. Bulk-submitted via submitFullQuizAction at finalize.
  const [draftAnswers, setDraftAnswers] = useState<Map<number, Choice>>(() => new Map());
  const [finalizing, setFinalizing] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [loadingPreviousQuestion, setLoadingPreviousQuestion] = useState(false);
  const [, startTransition] = useTransition();
  const refillInFlight = useRef(false);
  // Synchronous guards: state-based `submitting` is read from a stale closure
  // when handleSubmit fires twice in the same tick (key repeat, double-click,
  // form Enter + button click). Refs let us bail out before scheduling a
  // second recordAttempt for the same question.
  const submittingRef = useRef(false);
  const lastRecordedQuestionId = useRef<number | null>(null);
  // Becomes true once the mount-time restore has run. Gates the persistence
  // effect so the initial render can't overwrite a saved snapshot with empty
  // state before it has been rehydrated.
  const sessionRestoredRef = useRef(false);
  // Consecutive correct answers in this session (immediate mode only).
  const [runStreak, setRunStreak] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Keyboard shortcuts: the handler closes over render-time state and the
  // handlers defined below the early returns, so it is rebuilt every render
  // and a single window listener forwards to the latest one.
  const keyHandlerRef = useRef<((e: KeyboardEvent) => void) | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current?.(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Load persisted mode after mount (avoid SSR/CSR mismatch) and, for full
  // mode, rehydrate any in-progress draft so progress survives navigation,
  // refresh, accidental back, or a tab/browser crash.
  useEffect(() => {
    let restoredMode: AnswerMode = "immediate";
    try {
      const stored = window.localStorage.getItem(MODE_STORAGE_KEY);
      if (stored === "immediate" || stored === "full") restoredMode = stored;
    } catch {
      /* ignore storage errors */
    }
    setMode(restoredMode);

    if (restoredMode === "full") {
      try {
        const raw = window.localStorage.getItem(SESSION_STORAGE_PREFIX + props.quizId);
        if (raw) {
          const snap = JSON.parse(raw) as FullSessionSnapshot;
          if (snap && snap.v === SESSION_SNAPSHOT_VERSION && Array.isArray(snap.queue)) {
            setQueue(snap.queue);
            setPast(snap.past);
            setDraftAnswers(new Map(snap.draftAnswers));
            setUnsureIds(new Set(snap.unsureIds));
            setEliminated(Object.fromEntries(snap.eliminated ?? []));
            setAnswered(snap.answered);
            setCorrect(snap.correct);
            setHasMore(snap.hasMore);
            servedIds.current = new Set([
              ...snap.queue.map((q) => q.id),
              ...snap.past.map((p) => p.question.id),
            ]);
          }
        }
      } catch {
        /* ignore corrupt / oversized snapshots */
      }
    } else if (props.initialPast.length > 0) {
      // Immediate mode (attempts already durable server-side): seed the
      // back-stack from DB history so "previous question" works on resume.
      setPast(props.initialPast);
      for (const p of props.initialPast) servedIds.current.add(p.question.id);
    }
    sessionRestoredRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.quizId]);

  const changeMode = useCallback((next: AnswerMode) => {
    setMode(next);
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, next);
    } catch {
      /* ignore storage errors */
    }
  }, []);

  // Persist the full-mode draft after every change. Keyed per quiz so each
  // exam recovers independently. Skipped in immediate mode (already durable
  // server-side) and until the mount-time restore has completed.
  useEffect(() => {
    if (!sessionRestoredRef.current) return;
    if (mode !== "full") return;
    try {
      const snap: FullSessionSnapshot = {
        v: SESSION_SNAPSHOT_VERSION,
        queue,
        past,
        draftAnswers: Array.from(draftAnswers.entries()),
        unsureIds: Array.from(unsureIds),
        eliminated: Object.entries(eliminated).map(([id, ks]) => [Number(id), ks]),
        answered,
        correct,
        hasMore,
      };
      window.localStorage.setItem(
        SESSION_STORAGE_PREFIX + props.quizId,
        JSON.stringify(snap),
      );
    } catch {
      /* ignore storage quota / serialization errors */
    }
  }, [mode, queue, past, draftAnswers, unsureIds, eliminated, answered, correct, hasMore, props.quizId]);

  // Track every question id we have served the client (consumed or queued), so
  // refill requests don't redeliver the same one before the server has seen
  // the new Attempt rows.
  const servedIds = useRef<Set<number>>(new Set(props.initialBatch.map((q) => q.id)));

  const current = queue[0];
  const remainingAfterCurrent = queue.length - 1;

  const refill = useCallback(async () => {
    if (refillInFlight.current || !hasMore) return;
    refillInFlight.current = true;
    try {
      const result = await loadQuizBatchAction({
        quizId: props.quizId,
        excludeIds: Array.from(servedIds.current),
        count: 5,
      });
      const fresh = result.questions.filter((q) => !servedIds.current.has(q.id));
      if (fresh.length > 0) {
        for (const q of fresh) servedIds.current.add(q.id);
        setQueue((prev) => [...prev, ...fresh]);
      }
      setHasMore(result.hasMore);
    } catch (err) {
      console.error("[quiz] failed to load next batch", err);
    } finally {
      refillInFlight.current = false;
    }
  }, [hasMore, props.quizId]);

  // Background-refill when the queue runs low.
  useEffect(() => {
    if (remainingAfterCurrent < REFILL_THRESHOLD && hasMore) {
      void refill();
    }
  }, [remainingAfterCurrent, hasMore, refill]);

  // If the queue is empty but more is available on the server, fetch it
  // before showing the finished screen.
  useEffect(() => {
    if (queue.length === 0 && hasMore) void refill();
  }, [queue.length, hasMore, refill]);

  // The question whose answer is currently revealed (live immediate-mode submit
  // or revisiting a past answered question). Mirrors the `showReveal` gate used
  // in render, computed early so the loader effect keeps a stable hook order.
  const pastEntryForReveal = viewingIndex !== -1 ? past[viewingIndex] : null;
  const revealedQuestionForDist = pastEntryForReveal
    ? mode === "immediate" && pastEntryForReveal.chosen !== null
      ? pastEntryForReveal.question.id
      : null
    : mode === "immediate" &&
        revealed &&
        revealedQuestionId !== null &&
        current?.id === revealedQuestionId
      ? current.id
      : null;

  // Lazily load the per-option answer distribution once an answer is revealed.
  // handleSubmit drops the cached entry after the attempt is recorded so this
  // refetches with the user's own attempt included.
  useEffect(() => {
    if (revealedQuestionForDist === null) return;
    if (distributions.has(revealedQuestionForDist)) return;
    let cancelled = false;
    const qid = revealedQuestionForDist;
    getAnswerDistributionAction(qid)
      .then((d) => {
        if (!cancelled) setDistributions((prev) => new Map(prev).set(qid, d));
      })
      .catch((err) => console.error("[quiz] failed to load answer distribution", err));
    return () => {
      cancelled = true;
    };
  }, [revealedQuestionForDist, distributions]);

  const totalForProgress = Math.max(props.totalQ, answered);
  const progressPct = totalForProgress > 0 ? Math.round((answered / totalForProgress) * 100) : 0;

  // ── Finished ────────────────────────────────────────────────────────────
  // Re-armed below once a question is on screen.
  keyHandlerRef.current = null;
  if (queue.length === 0 && !hasMore && !refillInFlight.current) {
    const skippedQs = past.filter((p) => p.chosen === null).map((p) => p.question);
    const answeredEntries = past.filter((p) => p.chosen !== null);
    const unsureQs = past
      .filter((p) => unsureIds.has(p.question.id))
      .map((p) => p.question);
    const hasNothingToReview = skippedQs.length === 0 && unsureQs.length === 0;

    // For immediate mode: if nothing pending and the user already saw all
    // answers inline, jump straight to the celebratory finished screen
    // (existing behavior preserved).
    if (mode === "immediate" && (finishConfirmed || hasNothingToReview)) {
      const chapterResults = groupResultsByChapter(
        answeredEntries.map((p) => ({
          chapter: p.question.chapter,
          isCorrect:
            p.chosen === p.question.answer.correctAnswer ||
            p.question.answer.acceptedAnswers.includes(p.chosen!),
        })),
      );
      return (
        <div className="mx-auto max-w-lg animate-fade-in space-y-6 py-6 sm:py-10">
          <div className="text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-success/10">
              <CheckCircle2 className="h-7 w-7 text-success" />
            </div>
            <h1 className="font-display text-3xl font-bold">{t.finishedTitle}</h1>
            <p className="mt-1 text-sm text-muted-foreground" dir="auto">{props.quizName}</p>
          </div>
          <QuizResultSummary
            quizId={props.quizId}
            correct={correct}
            total={answered}
            chapters={chapterResults}
            t={t}
            chapterLabel={common.chapter}
          >
            <Button asChild size="lg" variant={correct < answered ? "outline" : "default"} className="sm:flex-1">
              <Link href={`/quiz/${props.quizId}/review`} className="gap-2">
                <ClipboardList className="h-4 w-4" />
                {t.reviewAnswers}
              </Link>
            </Button>
          </QuizResultSummary>
          <div className="flex flex-wrap justify-center gap-2">
            <Button asChild variant="ghost">
              <Link href="/progress" className="gap-2">
                <BarChart2 className="h-4 w-4" />
                {t.backToStats}
              </Link>
            </Button>
            <Button asChild variant="ghost">
              <Link href="/study/new">{t.newQuiz}</Link>
            </Button>
          </div>
        </div>
      );
    }

    // Unified pre-finish summary: skipped + unsure + (full mode) all answers.
    return (
      <div className="mx-auto max-w-3xl animate-fade-in py-2">
        <div className="text-center">
          <h1 className="font-display text-2xl font-bold">{t.summaryTitle}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{t.summaryIntro}</p>
        </div>

        {skippedQs.length > 0 && (
          <Card className="mt-6">
            <CardContent className="pt-5 pb-5">
              <p className="mb-3 text-sm font-semibold">
                {t.summarySkippedSection} ({skippedQs.length})
              </p>
              <ul className="divide-y">
                {skippedQs.map((q) => (
                  <li
                    key={q.id}
                    className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <Badge variant="secondary" className="shrink-0 text-xs">
                      {common.chapter} {q.chapter.number}
                    </Badge>
                    <span className="line-clamp-2 flex-1 text-sm leading-snug">
                      {q.stem}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => requeueSkipped([q])}
                    >
                      {t.answerSkipped}
                    </Button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        {unsureQs.length > 0 && (
          <Card className="mt-4">
            <CardContent className="pt-5 pb-5">
              <p className="mb-3 text-sm font-semibold">
                {t.summaryUnsureSection} ({unsureQs.length})
              </p>
              <ul className="divide-y">
                {unsureQs.map((q) => {
                  const isAnswered = past.some(
                    (p) => p.question.id === q.id && p.chosen !== null,
                  );
                  return (
                    <li
                      key={q.id}
                      className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <Badge variant="secondary" className="shrink-0 text-xs">
                        {common.chapter} {q.chapter.number}
                      </Badge>
                      <span className="line-clamp-2 flex-1 text-sm leading-snug">
                        {q.stem}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          isAnswered
                            ? mode === "full"
                              ? requeueAnswered(q.id)
                              : jumpToPast(q.id)
                            : requeueSkipped([q])
                        }
                      >
                        {mode === "full" && isAnswered
                          ? t.changeAnswer
                          : isAnswered
                          ? t.reviewQuestion
                          : t.answerSkipped}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        )}

        {mode === "full" && answeredEntries.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer rounded-md bg-muted/40 px-4 py-2 text-sm font-medium">
              {t.summaryAnsweredSection} ({answeredEntries.length})
            </summary>
            <Card className="mt-2">
              <CardContent className="pt-5 pb-5">
                <ul className="divide-y">
                  {answeredEntries.map((entry) => (
                    <li
                      key={entry.question.id}
                      className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <Badge variant="secondary" className="shrink-0 text-xs">
                        {common.chapter} {entry.question.chapter.number}
                      </Badge>
                      <span className="line-clamp-2 flex-1 text-sm leading-snug">
                        {entry.question.stem}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => requeueAnswered(entry.question.id)}
                      >
                        {t.changeAnswer}
                      </Button>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </details>
        )}

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
          {mode === "full" ? (
            <Button
              size="lg"
              onClick={finalizeFullQuiz}
              disabled={finalizing || answeredEntries.length === 0}
            >
              {finalizing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t.submittingQuiz}
                </>
              ) : (
                t.submitQuiz
              )}
            </Button>
          ) : (
            <Button size="lg" onClick={() => setFinishConfirmed(true)}>
              {t.finishAnyway}
            </Button>
          )}
        </div>
      </div>
    );
  }

  // ── Loading next (queue temporarily empty while refilling) ─────────────
  if (!current) {
    return (
      <div className="mx-auto max-w-3xl py-20 text-center text-muted-foreground">
        <Loader2 className="mx-auto mb-3 h-6 w-6 animate-spin" />
        <p className="text-sm">{t.loadingNext}</p>
      </div>
    );
  }

  function handleSubmit(e?: React.FormEvent | React.MouseEvent) {
    if (e && "preventDefault" in e) e.preventDefault();
    if (viewingIndex !== -1) return;
    if (!chosen || submittingRef.current) return;
    if (mode === "immediate" && revealed) return;
    const questionId = current!.id;
    // Block re-submission for the same question even if `submitting` state hasn't
    // committed yet (key-repeat / double-fire).
    if (lastRecordedQuestionId.current === questionId) return;
    submittingRef.current = true;
    lastRecordedQuestionId.current = questionId;
    setSubmitting(true);

    // Optimistic counters; server confirms in background.
    const isCorrect =
      chosen === current!.answer.correctAnswer || current!.answer.acceptedAnswers.includes(chosen);
    setAnswered((n) => n + 1);
    if (isCorrect) setCorrect((n) => n + 1);

    if (mode === "immediate") {
      setRunStreak((s) => (isCorrect ? s + 1 : 0));
      // A short tap for right, a double buzz for wrong (phones that support it).
      try {
        navigator.vibrate?.(isCorrect ? 15 : [30, 60, 30]);
      } catch {
        /* unsupported */
      }
      setRevealed(true);
      setRevealedQuestionId(questionId);
      const payload = {
        quizId: props.quizId,
        questionId,
        chosen,
        eliminated: eliminated[questionId] ?? [],
      };
      startTransition(() => {
        recordAttemptAction(payload)
          .catch((err) => console.error("[quiz] failed to record attempt", err))
          .finally(() => {
            submittingRef.current = false;
            setSubmitting(false);
            // Drop any distribution snapshot fetched before the attempt was
            // persisted so the loader effect refetches with this attempt included.
            setDistributions((prev) => {
              if (!prev.has(questionId)) return prev;
              const next = new Map(prev);
              next.delete(questionId);
              return next;
            });
          });
      });
    } else {
      // Full-quiz mode: buffer the answer locally and silently advance.
      // Recording is deferred to submitFullQuizAction at finalize so the user
      // can revisit and change any answer (including ones marked "unsure")
      // before the quiz is committed.
      setDraftAnswers((prev) => {
        const next = new Map(prev);
        next.set(questionId, chosen!);
        return next;
      });
      setPast((prev) => [...prev, { question: current!, chosen: chosen! }]);
      setQueue((prev) => prev.slice(1));
      setChosen(null);
      setRevealed(false);
      setRevealedQuestionId(null);
      submittingRef.current = false;
      setSubmitting(false);
      lastRecordedQuestionId.current = null;
    }
  }

  function handleNext() {
    // If we're reviewing a past question, step forward through past until we
    // run out and then return to the live question.
    if (viewingIndex !== -1) {
      if (viewingIndex < past.length - 1) {
        setViewingIndex(viewingIndex + 1);
      } else {
        setViewingIndex(-1);
      }
      return;
    }
    // Live immediate-mode advance after revealing the answer. The reveal can
    // leave the page scrolled deep into the explanation: start the next
    // question from the top.
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: "smooth" });
    setPast((prev) => [...prev, { question: current!, chosen: chosen! }]);
    setQueue((prev) => prev.slice(1));
    setChosen(null);
    setRevealed(false);
    setRevealedQuestionId(null);
    // Allow the next question to be recorded.
    lastRecordedQuestionId.current = null;
  }

  function handlePrev() {
    if (past.length === 0) return;
    if (viewingIndex === -1) {
      setViewingIndex(past.length - 1);
    } else if (viewingIndex > 0) {
      setViewingIndex(viewingIndex - 1);
    }
  }

  function handleSkip() {
    if (!current) return;
    // Always skip the LIVE current question, even if the user is currently
    // viewing a past question — return them to the live view first.
    setPast((prev) => [...prev, { question: current, chosen: null }]);
    setQueue((prev) => prev.slice(1));
    setChosen(null);
    setRevealed(false);
    setRevealedQuestionId(null);
    setViewingIndex(-1);
    lastRecordedQuestionId.current = null;
  }

  function toggleEliminated(questionId: number, key: Choice) {
    setEliminated((prev) => {
      const current = prev[questionId] ?? [];
      const next = current.includes(key)
        ? current.filter((k) => k !== key)
        : [...current, key];
      return { ...prev, [questionId]: next };
    });
    // If we just eliminated the currently-chosen option on the LIVE question,
    // clear the selection so Submit becomes disabled.
    if (viewingIndex === -1 && chosen === key) {
      const already = eliminated[questionId]?.includes(key) ?? false;
      if (!already) setChosen(null);
    }
  }

  function requeueSkipped(questions: QuestionPayload[]) {
    if (questions.length === 0) return;
    const ids = new Set(questions.map((q) => q.id));
    setPast((prev) => prev.filter((p) => !(p.chosen === null && ids.has(p.question.id))));
    setQueue((prev) => [...questions, ...prev]);
    setViewingIndex(-1);
    setChosen(null);
    setRevealed(false);
    setRevealedQuestionId(null);
    lastRecordedQuestionId.current = null;
  }

  // Reorder the queue so that the given upcoming question becomes the live one.
  // Used by the mid-quiz progress summary to "jump" to a not-yet-answered
  // question that's already loaded in the batch.
  function jumpToUpcoming(questionId: number) {
    setQueue((prev) => {
      const idx = prev.findIndex((q) => q.id === questionId);
      if (idx === -1) return prev;
      const target = prev[idx];
      return [target, ...prev.slice(0, idx), ...prev.slice(idx + 1)];
    });
    setViewingIndex(-1);
    setChosen(null);
    setRevealed(false);
    setRevealedQuestionId(null);
    lastRecordedQuestionId.current = null;
  }

  // Load and navigate to a previously answered question (from DB, not current session)
  async function viewPreviousQuestion(questionId: number) {
    setLoadingPreviousQuestion(true);
    try {
      const result = await loadQuestionAttemptAction(props.quizId, questionId);
      if (result) {
        // Add the question to past as an already-answered entry (read-only review)
        const newEntry = { question: result.question, chosen: result.attempt?.chosen ?? null };
        const newIndex = past.length; // index of the entry we're about to add
        setPast((prev) => [...prev, newEntry]);
        setViewingIndex(newIndex);
        setChosen(null);
        setRevealed(false);
        setRevealedQuestionId(null);
        lastRecordedQuestionId.current = null;
        setSummaryOpen(false);
      }
    } catch (err) {
      console.error("[quiz] failed to load previous question", err);
    } finally {
      setLoadingPreviousQuestion(false);
    }
  }

  // Pop a previously-answered question (full mode only) so the user can
  // change their answer before final submission. Removes the past entry,
  // drops the draft, decrements optimistic counters, prepends to the queue.
  function requeueAnswered(questionId: number) {
    const entry = past.find((p) => p.question.id === questionId && p.chosen !== null);
    if (!entry) return;
    const wasCorrect = entry.chosen === entry.question.answer.correctAnswer;
    setPast((prev) => prev.filter((p) => p !== entry));
    setDraftAnswers((prev) => {
      if (!prev.has(questionId)) return prev;
      const next = new Map(prev);
      next.delete(questionId);
      return next;
    });
    setAnswered((n) => Math.max(0, n - 1));
    if (wasCorrect) setCorrect((n) => Math.max(0, n - 1));
    setQueue((prev) => [entry.question, ...prev]);
    setViewingIndex(-1);
    setChosen(null);
    setRevealed(false);
    setRevealedQuestionId(null);
    lastRecordedQuestionId.current = null;
  }

  function toggleUnsure(questionId: number) {
    setUnsureIds((prev) => {
      const next = new Set(prev);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  }

  // Jump to a previously-answered question in immediate mode (read-only
  // review of the recorded answer).
  function jumpToPast(questionId: number) {
    const idx = past.findIndex((p) => p.question.id === questionId);
    if (idx === -1) return;
    setViewingIndex(idx);
  }

  // Full-mode in-place answer change while viewing a past answered question.
  // Updates both the past entry and the draft buffer; recomputes optimistic
  // counters when correctness flips.
  function changePastAnswer(questionId: number, choice: Choice) {
    let prevChosen: Choice | null = null;
    let correctAnswer: Choice | null = null;
    setPast((prev) => {
      const idx = prev.findIndex((p) => p.question.id === questionId);
      if (idx === -1) return prev;
      prevChosen = prev[idx].chosen;
      correctAnswer = prev[idx].question.answer.correctAnswer;
      if (prevChosen === choice) return prev;
      const next = prev.slice();
      next[idx] = { ...next[idx], chosen: choice };
      return next;
    });
    setDraftAnswers((prev) => {
      if (prev.get(questionId) === choice) return prev;
      const next = new Map(prev);
      next.set(questionId, choice);
      return next;
    });
    if (correctAnswer && prevChosen !== choice) {
      const wasCorrect = prevChosen === correctAnswer;
      const isCorrect = choice === correctAnswer;
      if (wasCorrect && !isCorrect) setCorrect((n) => Math.max(0, n - 1));
      else if (!wasCorrect && isCorrect) setCorrect((n) => n + 1);
    }
  }

  async function finalizeFullQuiz() {
    if (finalizing) return;
    const answers = Array.from(draftAnswers.entries()).map(([questionId, chosen]) => ({
      questionId,
      chosen,
      eliminated: eliminated[questionId] ?? [],
    }));
    if (answers.length === 0) return;
    setFinalizing(true);
    try {
      await submitFullQuizAction({ quizId: props.quizId, answers });
      try {
        window.localStorage.removeItem(SESSION_STORAGE_PREFIX + props.quizId);
        // Keep the "unsure" marks for the review page's Unsure filter
        // (they aren't stored server-side).
        if (unsureIds.size > 0) {
          window.localStorage.setItem(UNSURE_STORAGE_PREFIX + props.quizId, JSON.stringify([...unsureIds]));
        }
      } catch {
        /* ignore storage errors */
      }
      router.replace(`/quiz/${props.quizId}/review`);
    } catch (err) {
      console.error("[quiz] failed to submit full quiz", err);
      setFinalizing(false);
    }
  }

  const isViewingPast = viewingIndex !== -1;
  const pastEntry = isViewingPast ? past[viewingIndex] : null;
  const isViewingSkipped = pastEntry !== null && pastEntry.chosen === null;
  const display = pastEntry ? pastEntry.question : current;
  const displayChosen: Choice | null = pastEntry ? pastEntry.chosen : chosen;
  // In full mode we never expose correctness — even when revisiting a past
  // answered question via Prev. The user can still see their own choice
  // (highlighted) but no green/red colors and no explanation card.
  const displayRevealed =
    pastEntry
      ? mode === "immediate" && pastEntry.chosen !== null
      : revealed && revealedQuestionId !== null && current?.id === revealedQuestionId;
  const correctChoice = display.answer.correctAnswer;
  const acceptedChoices = display.answer.acceptedAnswers ?? [];
  const isCorrectChoice =
    displayRevealed &&
    displayChosen !== null &&
    (displayChosen === correctChoice || acceptedChoices.includes(displayChosen));
  const showReveal = displayRevealed && (isViewingPast || mode === "immediate");
  const canGoPrev = past.length > 0 && (viewingIndex === -1 || viewingIndex > 0);
  const skippedRemaining = past.filter((p) => p.chosen === null).map((p) => p.question);
  const isViewingAnsweredPast = isViewingPast && pastEntry !== null && pastEntry.chosen !== null;

  // What the main button (and Enter) does right now; mirrors the button below.
  const primaryAction: (() => void) | null = displayRevealed
    ? handleNext
    : isViewingSkipped
      ? () => requeueSkipped([pastEntry!.question])
      : isViewingAnsweredPast
        ? () => setViewingIndex(viewingIndex < past.length - 1 ? viewingIndex + 1 : -1)
        : chosen && !submitting
          ? () => handleSubmit()
          : null;

  keyHandlerRef.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const el = e.target as HTMLElement | null;
    const isRadio = el instanceof HTMLInputElement && el.type === "radio";
    if (el && !isRadio && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    // Leave keys alone while a dialog or menu is open.
    if (document.querySelector('[role="dialog"], [role="menu"]')) return;

    if (e.key === "?") {
      e.preventDefault();
      setShortcutsOpen(true);
      return;
    }

    const digit = /^(?:Digit|Numpad)([1-4])$/.exec(e.code);
    if (digit) {
      const k = OPTION_KEYS[Number(digit[1]) - 1];
      const isEliminated = eliminated[display.id]?.includes(k) ?? false;
      if (e.shiftKey) {
        if (!displayRevealed && !isViewingPast) {
          e.preventDefault();
          toggleEliminated(display.id, k);
        }
        return;
      }
      if (displayRevealed || isEliminated) return;
      if (isViewingPast) {
        if (mode === "full" && isViewingAnsweredPast) changePastAnswer(display.id, k);
        return;
      }
      e.preventDefault();
      setChosen(k);
      return;
    }

    const nextKey = props.uiLocale === "he" ? "ArrowLeft" : "ArrowRight";
    const prevKey = props.uiLocale === "he" ? "ArrowRight" : "ArrowLeft";
    switch (e.key) {
      case "Enter":
        // A focused button or link handles Enter itself.
        if (el && /^(BUTTON|A)$/.test(el.tagName)) return;
        if (primaryAction) {
          e.preventDefault();
          primaryAction();
        }
        return;
      case "ArrowUp":
      case "ArrowDown":
        if (isRadio) e.preventDefault();
        return;
    }
    if (e.key === nextKey || e.key === prevKey) {
      if (isRadio) e.preventDefault();
      if (e.key === prevKey) {
        if (canGoPrev) handlePrev();
      } else if (displayRevealed || isViewingAnsweredPast) {
        primaryAction?.();
      }
      return;
    }
    if (e.code === "KeyB") {
      document.querySelector<HTMLButtonElement>("[data-quiz-bookmark]")?.click();
    } else if (e.code === "KeyS" && current && !displayRevealed) {
      handleSkip();
    }
  };

  const shortcutRows: [string[], string][] = [
    [["1", "2", "3", "4"], t.shortcutSelect],
    [["Shift", "1–4"], t.shortcutEliminate],
    [["Enter"], t.shortcutSubmit],
    [props.uiLocale === "he" ? ["→", "←"] : ["←", "→"], t.shortcutNav],
    [["B"], t.shortcutBookmark],
    [["S"], t.shortcutSkip],
    [["?"], t.shortcutHelp],
  ];

  return (
    <div className="mx-auto max-w-3xl pb-24 sm:pb-0">
      <div className="space-y-5">
        {/* Focus bar: replaces the site header while answering questions */}
        <div className="sticky top-0 z-30 -mx-4 -mt-5 space-y-1.5 sm:-mt-8 border-b bg-background/95 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-md">
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <div className="flex min-w-0 items-center gap-1.5">
              <Link
                href="/study"
                aria-label={t.exitQuiz}
                title={t.exitQuiz}
                className="-ms-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </Link>
              <span className="truncate font-medium text-foreground">{props.quizName}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {mode === "immediate" && runStreak >= 3 && (
                <span
                  key={runStreak}
                  className="inline-flex animate-fade-in items-center gap-0.5 font-semibold text-orange-500"
                  title={t.inARow(runStreak)}
                  aria-label={t.inARow(runStreak)}
                >
                  <Flame className="h-3.5 w-3.5" />
                  {runStreak}
                </span>
              )}
              <span>
                {mode === "immediate"
                  ? t.progress(answered, props.totalQ, correct)
                  : t.progressNoCorrect(answered, props.totalQ)}
              </span>
              <button
                type="button"
                onClick={() => setSummaryOpen(true)}
                className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-1 font-medium text-foreground transition-colors hover:bg-muted"
                aria-label={t.progressSummaryTitle}
              >
                <ListChecks className="h-3.5 w-3.5" />
                <span className="hidden min-[400px]:inline">{t.progressSummary}</span>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    aria-label={t.quizOptions}
                    title={t.quizOptions}
                  >
                    <MoreVertical className="h-4 w-4" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                    {t.answerModeLabel}
                  </DropdownMenuLabel>
                  {(["immediate", "full"] as const).map((m) => (
                    <DropdownMenuItem key={m} onSelect={() => changeMode(m)} className="gap-2">
                      <Check className={`h-4 w-4 ${mode === m ? "opacity-100" : "opacity-0"}`} />
                      {m === "immediate" ? t.modeImmediate : t.modeFull}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator className="hidden [@media(pointer:fine)]:block" />
                  <DropdownMenuItem
                    onSelect={() => setShortcutsOpen(true)}
                    className="hidden gap-2 [@media(pointer:fine)]:flex"
                  >
                    <Keyboard className="h-4 w-4" />
                    {t.shortcutsTitle}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          <Progress value={progressPct} className="h-1.5" />
        </div>

        {/* Chapter pill + bookmark + unsure */}
        <div className="flex items-center gap-2">
          <Badge variant="secondary" className="text-xs">
            {common.chapter} {display.chapter.number}
          </Badge>
          {mode === "full" && (
            <Badge variant="outline" className="shrink-0 text-xs">
              {t.modeFull}
            </Badge>
          )}
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={display.chapter.title}>
            {display.chapter.title}
          </span>
          {mode === "full" && (
            <UnsureToggle
              marked={unsureIds.has(display.id)}
              onToggle={() => toggleUnsure(display.id)}
              labels={{
                mark: t.markUnsure,
                unmark: t.unmarkUnsure,
                marked: t.unsureMarked,
                label: t.unsureLabel,
              }}
            />
          )}
          <BookmarkToggle
            key={display.id}
            questionId={display.id}
            initialBookmarked={display.bookmarked}
            labels={{
              add: t.addBookmark,
              remove: t.removeBookmark,
              bookmarked: t.bookmarked,
              bookmark: t.bookmark,
            }}
            onChange={(b) => {
              // mutate the queue entry in place so re-renders see the new state
              display.bookmarked = b;
            }}
          />
        </div>

        {/* Screen readers: announce the result when an answer is revealed. */}
        <p className="sr-only" role="status" aria-live="polite">
          {showReveal
            ? isCorrectChoice
              ? t.correct
              : `${t.incorrect}. ${t.correctAnswerLabel} ${HEBREW_LETTERS[OPTION_KEYS.indexOf(correctChoice)]}, ${
                  display[`option${correctChoice}` as "optionA" | "optionB" | "optionC" | "optionD"]
                }`
            : ""}
        </p>

        {/* Question card */}
        <Card>
          <CardContent className="pt-6 space-y-5">
            <QuestionStem stem={display.stem} notInEdition={display.notInEdition} className="font-display text-lg leading-relaxed" />
            <QuestionImage url={display.imageUrl} alt={display.imageAlt} />
            <QuestionVideo url={display.videoUrl} />
            {display.source && (
              <p className="text-xs text-muted-foreground">
                {t.source}: {display.source}
              </p>
            )}

            <form
              onSubmit={(e) => {
                // Prevent implicit submission via Enter key on radios — the user
                // must explicitly click the submit button to reveal the answer.
                e.preventDefault();
              }}
              className="space-y-3"
            >
              {OPTION_KEYS.map((k, i) => {
                const isChosen = displayChosen === k;
                const isCorrectOption =
                  displayRevealed && (k === correctChoice || acceptedChoices.includes(k));
                const isWrongChosen =
                  displayRevealed &&
                  isChosen &&
                  k !== correctChoice &&
                  !acceptedChoices.includes(k);
                // Whether the user struck out this option. Shown even after the
                // answer is revealed, but toggling is disabled once revealed.
                const isEliminated = eliminated[display.id]?.includes(k) ?? false;
                const canEliminate = !displayRevealed && !isViewingPast;
                // In full mode while viewing a past answered question, allow
                // the user to switch their answer in place (no reveal).
                const canEditPast =
                  isViewingPast &&
                  mode === "full" &&
                  pastEntry !== null &&
                  pastEntry.chosen !== null;
                const isInteractive =
                  !displayRevealed && !isEliminated && (!isViewingPast || canEditPast);
                const optionText = display[`option${k}` as "optionA" | "optionB" | "optionC" | "optionD"];
                return (
                  <label
                    key={k}
                    onClick={
                      isEliminated && canEliminate
                        ? (e) => {
                            e.preventDefault();
                            toggleEliminated(display.id, k);
                          }
                        : undefined
                    }
                    onContextMenu={
                      canEliminate
                        ? (e) => {
                            e.preventDefault();
                            toggleEliminated(display.id, k);
                          }
                        : undefined
                    }
                    className={[
                      "flex items-start gap-3 rounded-lg border p-3.5 text-sm transition-colors",
                      // The radio is visually hidden: show keyboard focus on the card.
                      "has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring has-[input:focus-visible]:ring-offset-2 has-[input:focus-visible]:ring-offset-background",
                      displayRevealed
                        ? "cursor-default"
                        : isEliminated
                        ? "cursor-pointer hover:border-border hover:bg-muted/60"
                        : "cursor-pointer hover:border-primary/40 hover:bg-primary/5",
                      isCorrectOption
                        ? "border-success bg-success/10"
                        : isWrongChosen
                        ? "border-destructive bg-destructive/10"
                        : isEliminated
                        ? "border-border bg-muted/40 text-muted-foreground line-through opacity-60"
                        : isChosen
                        ? // Selected but not yet submitted: thicker teal outline, stronger
                          // tint and a filled letter so it stands out in light mode too.
                          "border-primary bg-primary/10 ring-1 ring-primary font-medium text-foreground shadow-sm"
                        : "border-border bg-background",
                      // Keep the strike-through on eliminated options even when the
                      // correct/wrong color highlight takes precedence above.
                      isEliminated ? "line-through" : "",
                    ].join(" ")}
                  >
                    <input
                      type="radio"
                      name="chosen"
                      value={k}
                      checked={isChosen}
                      onChange={() => {
                        if (!isInteractive) return;
                        if (canEditPast) changePastAnswer(display.id, k);
                        else setChosen(k);
                      }}
                      disabled={!isInteractive}
                      required
                      className="sr-only"
                    />
                    <span
                      className={[
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold",
                        isCorrectOption
                          ? "border-success bg-success text-white"
                          : isWrongChosen
                          ? "border-destructive bg-destructive text-white"
                          : isChosen && !displayRevealed
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-muted",
                      ].join(" ")}
                    >
                      {HEBREW_LETTERS[i]}
                    </span>
                    <span className="flex-1 leading-snug pt-0.5 text-start" dir={textDir(optionText)}>{optionText}</span>
                    {/* Explicit correct / wrong marker so the right answer is
                        unmistakable even when the user crossed it out. */}
                    {isCorrectOption && (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-success mt-0.5" />
                    )}
                    {isWrongChosen && (
                      <XCircle className="h-5 w-5 shrink-0 text-destructive mt-0.5" />
                    )}
                    {canEliminate && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          toggleEliminated(display.id, k);
                        }}
                        title={isEliminated ? t.restoreOption : t.eliminateOption}
                        aria-label={isEliminated ? t.restoreOption : t.eliminateOption}
                        className="-my-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        {isEliminated ? (
                          <RotateCcw className="h-3.5 w-3.5" />
                        ) : (
                          <X className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </label>
                );
              })}

              {/* Action bar: pinned to the bottom on phones (thumb reach, and
                  always visible under a long explanation), inline on desktop. */}
              <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md sm:static sm:z-auto sm:mt-1 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
                <div className="mx-auto flex max-w-3xl items-center gap-2">
                  {canGoPrev && (
                    <Button
                      type="button"
                      variant="outline"
                      size="lg"
                      onClick={handlePrev}
                      className="shrink-0 gap-1.5 px-3 sm:px-6"
                      aria-label={t.previousQuestion}
                      title={t.previousQuestion}
                    >
                      <ArrowRight className="h-4 w-4 ltr:rotate-180" />
                      <span className="hidden sm:inline">{t.previousQuestion}</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    className="flex-1"
                    size="lg"
                    disabled={!primaryAction}
                    onClick={() => primaryAction?.()}
                  >
                    {displayRevealed || isViewingAnsweredPast
                      ? t.nextQuestion
                      : isViewingSkipped
                        ? t.answerSkipped
                        : t.submitAnswer}
                  </Button>
                  {current && !displayRevealed && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="lg"
                      onClick={handleSkip}
                      className="shrink-0 px-3 sm:px-6"
                    >
                      {t.skipQuestion}
                    </Button>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(true)}
                className="mx-auto hidden items-center gap-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground [@media(pointer:fine)]:sm:flex"
              >
                <Keyboard className="h-3.5 w-3.5" />
                {t.shortcutsHint}
              </button>
            </form>
          </CardContent>
        </Card>

        {/* Reveal / explanation */}
        {showReveal && (
          <Card
            key={display.id}
            className={`border-2 animate-fade-in overflow-hidden ${
              isCorrectChoice ? "border-success/40" : "border-destructive/40"
            }`}
          >
            <div
              className={`px-5 py-4 flex items-start gap-3 ${
                isCorrectChoice ? "bg-success/10" : "bg-destructive/10"
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {isCorrectChoice ? (
                  <CheckCircle2 className="h-6 w-6 text-success" />
                ) : (
                  <XCircle className="h-6 w-6 text-destructive" />
                )}
              </div>
              <div className="flex-1 space-y-1.5">
                <p
                  className={`font-display text-lg font-bold leading-tight ${
                    isCorrectChoice ? "text-success" : "text-destructive"
                  }`}
                >
                  {isCorrectChoice ? t.correct : t.incorrect}
                </p>
                <div className="flex items-start gap-2 flex-wrap">
                  <span className="text-sm text-muted-foreground mt-0.5">{t.correctAnswerLabel}</span>
                  <span className="flex items-start gap-1.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-success text-white text-[11px] font-bold mt-0.5">
                      {HEBREW_LETTERS[OPTION_KEYS.indexOf(correctChoice)]}
                    </span>
                    <span className="text-sm font-medium leading-snug">
                      {display[`option${correctChoice}` as "optionA" | "optionB" | "optionC" | "optionD"]}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            <Separator />

            <CardContent className="pt-5 pb-6 px-6 space-y-5">
              {display.answer.explanation && (
                <>
                  <AnswerExplanation
                    explanation={display.answer.explanation}
                    evidenceCitations={display.answer.evidenceCitations}
                    whyOthersWrong={display.answer.whyOthersWrong}
                    correctAnswer={correctChoice}
                    acceptedAnswers={acceptedChoices}
                    userChoice={displayChosen ?? undefined}
                    options={[
                      { key: "A", text: display.optionA },
                      { key: "B", text: display.optionB },
                      { key: "C", text: display.optionC },
                      { key: "D", text: display.optionD },
                    ]}
                    insufficientEvidence={display.answer.insufficientEvidence}
                    explanationImageUrl={display.answer.explanationImageUrl}
                    explanationImageAlt={display.answer.explanationImageAlt}
                    locale={props.contentLocale}
                    questionId={display.id}
                    highlights={display.highlights}
                    highlightT={dict.highlights}
                    answerDistribution={distributions.get(display.id) ?? null}
                  />

                  <Separator className="opacity-50" />
                </>
              )}

              <ReportAnswerForm
                questionId={display.id}
                latestReport={display.latestReport}
                labels={{
                  reportButton: t.reportButton,
                  reportPlaceholder: t.reportPlaceholder,
                  sendReport: t.sendReport,
                  reportThanks: t.reportThanks,
                  pendingReport: t.pendingReport,
                  reportRespondedBadge: t.reportRespondedBadge,
                  reportClosedBadge: t.reportClosedBadge,
                  reportResponseHeader: t.reportResponseHeader,
                }}
              />

              {/* Advance to the next question straight from the bottom of the
                  reveal, so the user doesn't have to scroll back up. Phones
                  have the pinned action bar instead. */}
              <div className="hidden space-y-5 sm:block">
                <Separator className="opacity-50" />
                <Button
                  type="button"
                  className="w-full"
                  size="lg"
                  onClick={() => {
                    handleNext();
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  {t.nextQuestion}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Keyboard className="h-5 w-5" />
              {t.shortcutsTitle}
            </DialogTitle>
            <DialogDescription className="sr-only">{t.shortcutsTitle}</DialogDescription>
          </DialogHeader>
          <dl className="space-y-2.5 text-sm">
            {shortcutRows.map(([keys, label]) => (
              <div key={label} className="flex items-center justify-between gap-4">
                <dt>{label}</dt>
                <dd className="flex shrink-0 gap-1" dir="ltr">
                  {keys.map((k) => (
                    <kbd key={k} className="min-w-6 rounded border bg-muted px-1.5 py-0.5 text-center font-mono text-xs">
                      {k}
                    </kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>

      <ProgressSummaryDialog
        open={summaryOpen}
        onClose={() => setSummaryOpen(false)}
        past={past}
        queue={queue}
        totalQ={props.totalQ}
        hasMore={hasMore}
        mode={mode}
        unsureIds={unsureIds}
        chapterLabel={common.chapter}
        answered={answered}
        quizId={props.quizId}
        labels={{
          title: t.progressSummaryTitle,
          intro: t.progressSummaryIntro,
          answeredSection: t.progressSummaryAnswered,
          skippedSection: t.summarySkippedSection,
          unsureSection: t.summaryUnsureSection,
          upcomingSection: t.progressSummaryUpcoming,
          youAreHere: t.progressSummaryYouAreHere,
          moreUpcoming: t.progressSummaryMoreUpcoming,
          questionNum: t.progressSummaryQuestionNum,
          empty: t.summaryEmpty,
          close: t.progressSummaryClose,
          reviewQuestion: t.reviewQuestion,
          answerSkipped: t.answerSkipped,
          changeAnswer: t.changeAnswer,
        }}
        onJumpToPast={(id) => {
          jumpToPast(id);
          setSummaryOpen(false);
        }}
        onRequeueSkipped={(q) => {
          requeueSkipped([q]);
          setSummaryOpen(false);
        }}
        onRequeueAnswered={(id) => {
          requeueAnswered(id);
          setSummaryOpen(false);
        }}
        onJumpToUpcoming={(id) => {
          jumpToUpcoming(id);
          setSummaryOpen(false);
        }}
        onViewPreviousQuestion={(id) => {
          viewPreviousQuestion(id);
        }}
      />
    </div>
  );
}

function BookmarkToggle({
  questionId,
  initialBookmarked,
  labels,
  onChange,
}: {
  questionId: number;
  initialBookmarked: boolean;
  labels: { add: string; remove: string; bookmarked: string; bookmark: string };
  onChange?: (bookmarked: boolean) => void;
}) {
  const [bookmarked, setBookmarked] = useState(initialBookmarked);
  const [pending, startTransition] = useTransition();

  // Reset when the active question changes.
  useEffect(() => {
    setBookmarked(initialBookmarked);
  }, [questionId, initialBookmarked]);

  function toggle() {
    const optimistic = !bookmarked;
    setBookmarked(optimistic);
    onChange?.(optimistic);
    startTransition(() => {
      toggleBookmarkValueAction(questionId)
        .then((r) => {
          setBookmarked(r.bookmarked);
          onChange?.(r.bookmarked);
        })
        .catch((err) => {
          console.error("[quiz] bookmark toggle failed", err);
          setBookmarked(!optimistic);
          onChange?.(!optimistic);
        });
    });
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={pending}
      data-quiz-bookmark
      aria-pressed={bookmarked}
      title={bookmarked ? labels.remove : labels.add}
      className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors ${
        bookmarked
          ? "text-amber-500 hover:text-amber-600"
          : "text-muted-foreground hover:text-foreground"
      }`}
    >
      {bookmarked ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
      {bookmarked ? labels.bookmarked : labels.bookmark}
    </button>
  );
}

function UnsureToggle({
  marked,
  onToggle,
  labels,
}: {
  marked: boolean;
  onToggle: () => void;
  labels: { mark: string; unmark: string; marked: string; label: string };
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={marked ? labels.unmark : labels.mark}
      aria-pressed={marked}
      className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors ${
        marked
          ? "text-orange-500 hover:text-orange-600"
          : "text-muted-foreground hover:text-foreground"
      }`}
    >
      <HelpCircle className="h-3.5 w-3.5" />
      {marked ? labels.marked : labels.label}
    </button>
  );
}

type ProgressSummaryLabels = {
  title: string;
  intro: string;
  answeredSection: string;
  skippedSection: string;
  unsureSection: string;
  upcomingSection: string;
  youAreHere: string;
  moreUpcoming: (n: number) => string;
  questionNum: (n: number) => string;
  empty: string;
  close: string;
  reviewQuestion: string;
  answerSkipped: string;
  changeAnswer: string;
};

function ProgressSummaryDialog({
  open,
  onClose,
  past,
  queue,
  totalQ,
  hasMore,
  mode,
  unsureIds,
  chapterLabel,
  labels,
  onJumpToPast,
  onRequeueSkipped,
  onRequeueAnswered,
  onJumpToUpcoming,
  answered,
  quizId,
  onViewPreviousQuestion,
}: {
  open: boolean;
  onClose: () => void;
  past: { question: QuestionPayload; chosen: Choice | null }[];
  queue: QuestionPayload[];
  totalQ: number;
  hasMore: boolean;
  mode: AnswerMode;
  unsureIds: Set<number>;
  chapterLabel: string;
  labels: ProgressSummaryLabels;
  onJumpToPast: (questionId: number) => void;
  onRequeueSkipped: (q: QuestionPayload) => void;
  onRequeueAnswered: (questionId: number) => void;
  onJumpToUpcoming: (questionId: number) => void;
  answered: number;
  quizId: number;
  onViewPreviousQuestion: (questionId: number) => void;
}) {
  const [fullProgress, setFullProgress] = useState<{
    totalQ: number;
    answered: number;
    questions: Array<{ id: number; chapter: number; answered: boolean; stem: string }>;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) {
      setFullProgress(null);
      return;
    }
    setLoading(true);
    loadFullQuizProgressAction(quizId)
      .then((data) => {
        setFullProgress(data);
      })
      .catch((err) => {
        console.error("[quiz] failed to load progress", err);
      })
      .finally(() => {
        setLoading(false);
      });
  }, [open, quizId]);

  // Map of session-visible questions for actions (from past + queue)
  const sessionQuestionsMap = new Map<
    number,
    { question: QuestionPayload; chosen: Choice | null } | QuestionPayload
  >();
  past.forEach((p) => {
    sessionQuestionsMap.set(p.question.id, p);
  });
  queue.forEach((q) => {
    sessionQuestionsMap.set(q.id, q);
  });

  const currentPosition = answered + 1;

  if (!open) {
    return null;
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{labels.title}</DialogTitle>
          <DialogDescription>{labels.intro}</DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : fullProgress ? (
          <div className="flex-1 overflow-y-auto border rounded-lg">
            <table className="w-full table-fixed text-xs">
              <thead className="sticky top-0 bg-muted border-b">
                <tr>
                  <th className="px-2 py-1 text-start font-semibold w-10">#</th>
                  <th className="px-2 py-1 text-start font-semibold w-10">{chapterLabel}</th>
                  <th className="px-2 py-1 text-start font-semibold">Status</th>
                  <th className="px-2 py-1 text-end font-semibold w-16">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {fullProgress.questions.map((item, idx) => {
                  const isCurrentQuestion = idx + 1 === currentPosition;
                  const sessionQ = sessionQuestionsMap.get(item.id);
                  const canAction = sessionQ !== undefined;

                  let actionBtn: React.ReactNode = null;
                  if (canAction && item.answered) {
                    // Answered question in session
                    const isPastEntry = "question" in sessionQ;
                    actionBtn = (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-1.5 text-xs"
                        onClick={() => {
                          if (isPastEntry) {
                            if (mode === "full") onRequeueAnswered(item.id);
                            else onJumpToPast(item.id);
                          } else {
                            // In queue
                            const qIdx = queue.findIndex((q) => q.id === item.id);
                            if (qIdx > 0) onJumpToUpcoming(item.id);
                          }
                          onClose();
                        }}
                      >
                        {mode === "full" ? "שנה" : "הצג"}
                      </Button>
                    );
                  } else if (canAction && !item.answered) {
                    // Unanswered (skipped or upcoming) in session
                    const isPastEntry = "question" in sessionQ;
                    actionBtn = (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 px-1.5 text-xs"
                        onClick={() => {
                          if (isPastEntry) {
                            onRequeueSkipped(
                              (sessionQ as { question: QuestionPayload }).question,
                            );
                          } else {
                            const qIdx = queue.findIndex((q) => q.id === item.id);
                            if (qIdx > 0) onJumpToUpcoming(item.id);
                          }
                          onClose();
                        }}
                      >
                        {isPastEntry ? "ענה" : "הצג"}
                      </Button>
                    );
                  } else if (!canAction && item.answered) {
                    // Answered question NOT in session (outside current session scope)
                    actionBtn = (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-1.5 text-xs"
                        onClick={() => {
                          onViewPreviousQuestion(item.id);
                        }}
                      >
                        הצג
                      </Button>
                    );
                  }

                  return (
                    <tr
                      key={item.id}
                      className={`${isCurrentQuestion ? "bg-primary/5" : "hover:bg-muted/50"}`}
                    >
                      <td className="px-2 py-1 font-medium text-xs">{idx + 1}</td>
                      <td className="px-2 py-1 text-muted-foreground text-xs">{item.chapter}</td>
                      <td className="px-2 py-1">
                        <div className="flex items-center gap-1">
                          {item.answered ? (
                            <Badge variant="default" className="shrink-0 bg-green-500/20 text-green-700 text-[10px] px-1.5 py-0">
                              ✓
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="shrink-0 text-muted-foreground text-[10px] px-1.5 py-0">
                              -
                            </Badge>
                          )}
                          {unsureIds.has(item.id) && (
                            <Badge variant="outline" className="shrink-0 text-orange-600 text-[10px] px-1.5 py-0">
                              לא בטוח
                            </Badge>
                          )}
                          {isCurrentQuestion && (
                            <span className="shrink-0 text-[9px] font-semibold bg-primary/10 text-primary rounded px-1 py-0.5">
                              כאן
                            </span>
                          )}
                          <span
                            dir={textDir(item.stem)}
                            title={item.stem}
                            className="min-w-0 flex-1 truncate text-muted-foreground/90"
                          >
                            {item.stem}
                          </span>
                        </div>
                      </td>
                      <td className="px-2 py-1 text-end">{actionBtn}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{labels.empty}</p>
        )}

        <div className="flex justify-end pt-4">
          <Button type="button" variant="outline" onClick={onClose}>
            {labels.close}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
