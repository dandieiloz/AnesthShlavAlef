"use client";
import { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Bookmark,
  Calculator,
  CircleX,
  ClipboardList,
  Landmark,
  Pencil,
  RotateCcw,
  Sparkles,
  Undo2,
  X,
  Zap,
  Play,
  CalendarClock,
} from "lucide-react";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SubmitButton } from "@/components/SubmitButton";
import { getDictionary, type Dictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/locale";
import type { ConfidenceLevel } from "@/lib/scores/types";
import { cn } from "@/lib/utils";
import { ChapterPicker } from "./ChapterPicker";
import { QuestionLimitPicker, effectiveQuestionCount } from "./QuestionLimitPicker";
import { ScorePicker } from "./ScorePicker";
import { ChoiceCard, MobileActionBar, Section, ToggleRow } from "./parts";

type StudyNewT = Dictionary["studyNew"];

const MODE_STORAGE_KEY = "quizAnswerMode";
const SETUP_MODE_STORAGE_KEY = "quizSetupMode";
type AnswerMode = "immediate" | "full";
type SetupMode = "chapters" | "exam" | "scores" | "review";
type ReviewSource = "wrong" | "saved" | "due";

interface ChapterRow {
  id: number;
  number: number;
  title: string;
  learningUsefulnessIndex: number | null;
  questionCount: number;
  totalQuestionCount: number;
  questionCountNonOfficial: number;
  totalQuestionCountNonOfficial: number;
}

export interface ExamYearOption {
  year: number;
  suffix: string;
  total: number;
  remaining: number;
}

function toYearKey(y: ExamYearOption): string {
  return y.suffix ? `${y.year} ${y.suffix}` : `${y.year}`;
}
export interface ExamInstituteOption {
  institute: string;
  years: ExamYearOption[];
}

function buildAutoName(numbers: number[], t: StudyNewT): string {
  if (numbers.length === 0) return t.defaultName;
  const nums = [...numbers].sort((a, b) => a - b);
  if (nums.length === 1) return t.singleChapter(nums[0]);
  if (nums.length === 2) return t.twoChapters(nums[0], nums[1]);
  return t.multipleChapters(nums);
}

/** Default question limit per mode: chapter quizzes are short, exams/review take everything. */
function defaultLimit(mode: SetupMode): number | null {
  return mode === "chapters" ? 10 : null;
}

const CHIP_PREVIEW = 8;

export function QuizConfigSection({
  chapters,
  preselected = [],
  locale,
  examOptions,
  initialMode = "chapters",
  initialInstitute = null,
  initialYear = null,
  confidence = {},
  reviewCounts = { wrong: 0, saved: 0, due: 0 },
  initialReviewSource = "wrong",
  dateLabel = "",
}: {
  chapters: ChapterRow[];
  preselected?: number[];
  locale: Locale;
  examOptions: ExamInstituteOption[];
  initialMode?: SetupMode;
  initialInstitute?: string | null;
  initialYear?: string | null;
  confidence?: Record<string, ConfidenceLevel>;
  reviewCounts?: { wrong: number; saved: number; due: number };
  initialReviewSource?: ReviewSource;
  /** "DD.MM" appended to automatic quiz names so repeats are distinguishable. */
  dateLabel?: string;
}) {
  const dict = getDictionary(locale);
  const t = dict.studyNew;
  const tq = dict.quiz;
  const tScores = dict.scores;
  const dir = locale === "he" ? "rtl" : "ltr";

  const [setupMode, setSetupMode] = useState<SetupMode>(initialMode);
  const [answerMode, setAnswerMode] = useState<AnswerMode>("immediate");
  // Exam-by-institution quizzes default to the full exam (include already-seen
  // questions); by-chapter quizzes default to unseen-only.
  const [includeSeen, setIncludeSeen] = useState(initialMode === "exam");
  const [excludeOfficial, setExcludeOfficial] = useState(false);
  const [reviewSource, setReviewSource] = useState<ReviewSource>(initialReviewSource);
  const [selected, setSelected] = useState<Set<number>>(() => new Set(preselected));
  const [limit, setLimit] = useState<number | null>(defaultLimit(initialMode));
  const [nameTouched, setNameTouched] = useState(false);
  const [nameValue, setNameValue] = useState("");
  const [showAllChips, setShowAllChips] = useState(false);

  // ── Exam mode selections (URL-provided values win when valid) ──────────
  const initialInst = useMemo(() => {
    if (initialInstitute && examOptions.some((e) => e.institute === initialInstitute)) return initialInstitute;
    return examOptions[0]?.institute ?? "";
  }, [examOptions, initialInstitute]);
  const [institute, setInstitute] = useState<string>(initialInst);
  const yearsForInstitute = useMemo(
    () => examOptions.find((e) => e.institute === institute)?.years ?? [],
    [examOptions, institute],
  );
  const initialYrKey = useMemo(() => {
    if (initialYear) {
      const match = yearsForInstitute.find((y) => toYearKey(y) === initialYear);
      if (match) return toYearKey(match);
    }
    return yearsForInstitute[0] ? toYearKey(yearsForInstitute[0]) : null;
  }, [yearsForInstitute, initialYear]);
  const [pickedYearKey, setYearKey] = useState<string | null>(initialYrKey);
  // Fall back to the newest year when the picked one isn't offered by the
  // current institute (e.g. right after switching institute).
  const yearKey = yearsForInstitute.some((y) => toYearKey(y) === pickedYearKey)
    ? pickedYearKey
    : yearsForInstitute[0]
      ? toYearKey(yearsForInstitute[0])
      : null;

  // Restore the remembered answer mode and builder mode (unless the URL pinned one).
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(MODE_STORAGE_KEY);
      if (stored === "immediate" || stored === "full") setAnswerMode(stored);
      const storedSetup = window.localStorage.getItem(SETUP_MODE_STORAGE_KEY);
      if (
        !initialInstitute &&
        !initialYear &&
        initialMode === "chapters" &&
        preselected.length === 0 &&
        (storedSetup === "chapters" || storedSetup === "exam" || storedSetup === "scores" || storedSetup === "review")
      ) {
        applySetupMode(storedSetup, false);
      }
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function changeAnswerMode(next: AnswerMode) {
    setAnswerMode(next);
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  }

  function applySetupMode(next: SetupMode, persist = true) {
    setSetupMode(next);
    setIncludeSeen(next === "exam");
    setLimit(defaultLimit(next));
    if (!persist) return;
    try {
      window.localStorage.setItem(SETUP_MODE_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  }

  // ── Derived counts ──────────────────────────────────────────────────────
  const pickerChapters = useMemo(
    () =>
      chapters.map((c) => {
        const total = excludeOfficial ? c.totalQuestionCountNonOfficial : c.totalQuestionCount;
        const remaining = excludeOfficial ? c.questionCountNonOfficial : c.questionCount;
        return {
          id: c.id,
          number: c.number,
          title: c.title,
          learningUsefulnessIndex: c.learningUsefulnessIndex,
          questionCount: includeSeen ? total : remaining,
        };
      }),
    [chapters, includeSeen, excludeOfficial],
  );
  const selectedRows = useMemo(
    () => pickerChapters.filter((c) => selected.has(c.id)).sort((a, b) => a.number - b.number),
    [pickerChapters, selected],
  );

  const selectedYear = yearsForInstitute.find((y) => toYearKey(y) === yearKey) ?? null;
  const examAvailable = selectedYear ? (includeSeen ? selectedYear.total : selectedYear.remaining) : 0;
  const chaptersAvailable = selectedRows.reduce((sum, c) => sum + c.questionCount, 0);
  const availableCount =
    setupMode === "exam" ? examAvailable : setupMode === "review" ? reviewCounts[reviewSource] : chaptersAvailable;
  const finalCount = effectiveQuestionCount(limit, availableCount);

  // ── Name ────────────────────────────────────────────────────────────────
  const stamp = (base: string) => (dateLabel ? `${base} · ${dateLabel}` : base);
  const reviewBaseName =
    reviewSource === "wrong" ? t.reviewNameWrong : reviewSource === "due" ? t.reviewNameDue : t.reviewNameSaved;
  const autoName =
    setupMode === "exam"
      ? institute && yearKey
        ? `${institute} ${yearKey}`
        : t.defaultName
      : setupMode === "review"
        ? stamp(reviewBaseName)
        : selectedRows.length > 0
          ? stamp(buildAutoName(selectedRows.map((c) => c.number), t))
          : t.defaultName;
  const displayName = nameTouched ? nameValue : autoName;

  // ── Summary copy ────────────────────────────────────────────────────────
  const sourceLabel =
    setupMode === "exam"
      ? institute && yearKey
        ? `${institute} · ${yearKey}`
        : t.modeExam
      : setupMode === "review"
        ? reviewSource === "wrong"
          ? t.reviewWrong
          : reviewSource === "due"
            ? t.reviewDue
            : t.reviewSaved
        : selectedRows.length > 0
          ? t.summaryChapters(selectedRows.length)
          : t.summaryNoChapters;
  const blockedReason =
    availableCount > 0
      ? null
      : setupMode === "chapters" && selectedRows.length === 0
        ? t.pickChaptersFirst
        : setupMode === "review"
          ? t.reviewEmpty
          : t.nothingAvailable;

  const hasExamOptions = examOptions.length > 0;

  const modeCards: { key: SetupMode; icon: typeof BookOpen; title: string; desc: string; disabled?: boolean }[] = [
    { key: "chapters", icon: BookOpen, title: t.modeChapters, desc: t.modeChaptersDesc },
    { key: "exam", icon: Landmark, title: t.modeExam, desc: t.modeExamDesc, disabled: !hasExamOptions },
    { key: "review", icon: RotateCcw, title: t.modeReview, desc: t.modeReviewDesc },
    { key: "scores", icon: Calculator, title: tScores.modeScores, desc: t.modeScoresDesc },
  ];

  const visibleChips = showAllChips ? selectedRows : selectedRows.slice(0, CHIP_PREVIEW);

  return (
    <div className="space-y-5 sm:space-y-6">
      <input type="hidden" name="mode" value={setupMode} />

      {/* ── Mode ─────────────────────────────────────────────────────────── */}
      <div role="radiogroup" aria-label={t.setupMode} className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        {modeCards.map((m) => (
          <ChoiceCard
            key={m.key}
            selected={setupMode === m.key}
            onSelect={() => applySetupMode(m.key)}
            icon={m.icon}
            title={m.title}
            description={m.desc}
            disabled={m.disabled}
            compact
          />
        ))}
      </div>

      {setupMode === "scores" ? (
        <ScorePicker locale={locale} confidence={confidence} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_22rem] xl:gap-6">
          {/* ── Main column ─────────────────────────────────────────────── */}
          <div key={setupMode} className="min-w-0 animate-fade-in space-y-5">
            {setupMode === "chapters" && (
              <Section
                step={1}
                title={t.chooseChapters}
                hint={t.chooseChaptersHint}
                action={
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums",
                      selected.size > 0 ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {selected.size > 0 ? t.selectedSuffix(selected.size) : t.noneSelected}
                  </span>
                }
              >
                {/* Posted from state so chapters hidden by search/filters still count. */}
                {[...selected].map((id) => (
                  <input key={id} type="hidden" name="chapterIds" value={id} />
                ))}
                <ChapterPicker chapters={pickerChapters} selected={selected} onChange={setSelected} locale={locale} />
              </Section>
            )}

            {setupMode === "exam" && (
              <Section step={1} title={t.chooseExam} hint={t.chooseExamHint}>
                {!hasExamOptions ? (
                  <p className="text-sm text-muted-foreground">{t.noExamQuestions}</p>
                ) : (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label htmlFor="exam-institute" className="text-xs font-medium text-muted-foreground">
                        {t.chooseInstitute}
                      </label>
                      <SearchableSelect
                        id="exam-institute"
                        name="sourceInstitution"
                        value={institute}
                        onChange={(v) => setInstitute(v)}
                        options={examOptions.map((opt) => ({ value: opt.institute, label: opt.institute }))}
                        placeholder={t.chooseInstitute}
                        searchPlaceholder={t.chooseInstitute}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-muted-foreground">{t.chooseYear}</p>
                      <input type="hidden" name="sourceYear" value={yearKey ?? ""} />
                      <div
                        role="radiogroup"
                        aria-label={t.chooseYear}
                        className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4"
                      >
                        {yearsForInstitute.map((y) => {
                          const key = toYearKey(y);
                          const count = includeSeen ? y.total : y.remaining;
                          const active = key === yearKey;
                          return (
                            <button
                              key={key}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => setYearKey(key)}
                              className={cn(
                                "flex flex-col items-start rounded-lg border px-3 py-2.5 text-start transition-all",
                                active
                                  ? "border-primary bg-primary/[0.07] ring-1 ring-primary"
                                  : "bg-background hover:border-primary/40 hover:bg-muted/40",
                              )}
                            >
                              <span className={cn("text-sm font-bold tabular-nums", active && "text-primary")}>
                                {y.year}
                                {y.suffix && <span className="ms-1 font-medium">{y.suffix}</span>}
                              </span>
                              <span className={cn("text-xs tabular-nums", count === 0 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")}>
                                {t.questionsSuffix(count)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </Section>
            )}

            {setupMode === "review" && (
              <Section step={1} title={t.reviewSourceLabel} hint={t.reviewHint}>
                <input type="hidden" name="reviewSource" value={reviewSource} />
                <div className="grid gap-2 sm:grid-cols-3 sm:gap-3" role="radiogroup" aria-label={t.reviewSourceLabel}>
                  {(["due", "wrong", "saved"] as const).map((src) => (
                    <ChoiceCard
                      key={src}
                      selected={reviewSource === src}
                      onSelect={() => {
                        setReviewSource(src);
                        setLimit(null);
                      }}
                      icon={src === "wrong" ? CircleX : src === "due" ? CalendarClock : Bookmark}
                      title={src === "wrong" ? t.reviewWrong : src === "due" ? t.reviewDue : t.reviewSaved}
                      description={
                        src === "wrong" ? t.reviewWrongDesc : src === "due" ? t.reviewDueDesc : t.reviewSavedDesc
                      }
                      meta={
                        <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-foreground">
                          {reviewCounts[src]}
                        </span>
                      }
                    />
                  ))}
                </div>
              </Section>
            )}

            {/* ── Settings ──────────────────────────────────────────────── */}
            <Section step={2} title={t.settingsTitle}>
              <div className="space-y-6">
                <div className="space-y-2">
                  <p className="text-sm font-medium">{t.questionCount}</p>
                  <QuestionLimitPicker
                    limit={limit}
                    onChange={setLimit}
                    availableCount={availableCount}
                    locale={locale}
                  />
                </div>

                <div className="space-y-2">
                  <div>
                    <p className="text-sm font-medium">{t.answerMode}</p>
                    <p className="text-xs text-muted-foreground">{t.answerModeHint}</p>
                  </div>
                  <div role="radiogroup" aria-label={t.answerMode} className="grid gap-2 sm:grid-cols-2 sm:gap-3">
                    <ChoiceCard
                      selected={answerMode === "immediate"}
                      onSelect={() => changeAnswerMode("immediate")}
                      icon={Zap}
                      title={tq.modeImmediate}
                      description={t.immediateDesc}
                    />
                    <ChoiceCard
                      selected={answerMode === "full"}
                      onSelect={() => changeAnswerMode("full")}
                      icon={ClipboardList}
                      title={tq.modeFull}
                      description={t.fullDesc}
                    />
                  </div>
                </div>

                {setupMode !== "review" && (
                  <div className="divide-y rounded-lg border bg-muted/20 px-4 py-3">
                    <ToggleRow
                      name="includeSeen"
                      checked={includeSeen}
                      onChange={setIncludeSeen}
                      label={t.includeSeen}
                      description={t.includeSeenHint}
                    />
                    {setupMode === "chapters" && (
                      <ToggleRow
                        name="excludeOfficial"
                        checked={excludeOfficial}
                        onChange={setExcludeOfficial}
                        label={t.excludeOfficial}
                        description={t.excludeOfficialHint}
                      />
                    )}
                  </div>
                )}
                {setupMode === "chapters" && !includeSeen && (
                  <p className="flex items-start gap-2 text-xs text-muted-foreground">
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                    {t.spacedHint}
                  </p>
                )}
              </div>
            </Section>
          </div>

          {/* ── Summary (sticky on desktop, inline on mobile) ───────────── */}
          <aside className="lg:sticky lg:top-20">
            <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
              <div className="border-b bg-gradient-to-br from-primary/15 via-primary/5 to-transparent p-4 sm:p-5">
                <p className="text-xs font-semibold uppercase tracking-wide text-primary">{t.summaryTitle}</p>
                <div className="mt-2 flex items-baseline gap-2">
                  <span
                    key={finalCount}
                    className="animate-fade-in font-display text-4xl font-bold tabular-nums leading-none"
                  >
                    {finalCount}
                  </span>
                  <span className="text-sm text-muted-foreground">{t.summaryQuestions}</span>
                </div>
                {limit !== null && availableCount > finalCount && (
                  <p className="mt-1 text-xs text-muted-foreground">{t.outOfAvailable(availableCount)}</p>
                )}
              </div>

              <div className="space-y-4 p-4 sm:p-5">
                <dl className="space-y-2 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted-foreground">{t.summarySource}</dt>
                    <dd className="min-w-0 truncate text-end font-medium">{sourceLabel}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted-foreground">{t.answerMode}</dt>
                    <dd className="font-medium">{answerMode === "full" ? tq.modeFull : tq.modeImmediate}</dd>
                  </div>
                </dl>

                {setupMode === "chapters" && selectedRows.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {visibleChips.map((c) => (
                        <span
                          key={c.id}
                          title={c.title}
                          className="inline-flex max-w-full items-center gap-1 rounded-full border bg-background py-0.5 pe-1 ps-2 text-xs"
                        >
                          <span className="font-bold tabular-nums">{c.number}</span>
                          <span className="max-w-[8.5rem] truncate text-muted-foreground">{c.title}</span>
                          <button
                            type="button"
                            aria-label={t.removeChapter(c.number)}
                            onClick={() => {
                              const next = new Set(selected);
                              next.delete(c.id);
                              setSelected(next);
                            }}
                            className="flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                      {selectedRows.length > CHIP_PREVIEW && (
                        <button
                          type="button"
                          onClick={() => setShowAllChips((v) => !v)}
                          className="rounded-full px-2 py-0.5 text-xs font-medium text-primary hover:bg-primary/10"
                        >
                          {showAllChips ? t.showLess : t.moreCount(selectedRows.length - CHIP_PREVIEW)}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="quiz-name" className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                    <span>{t.quizName}</span>
                    {nameTouched && (
                      <button
                        type="button"
                        onClick={() => {
                          setNameTouched(false);
                          setNameValue("");
                        }}
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <Undo2 className="h-3 w-3" />
                        {t.resetName}
                      </button>
                    )}
                  </label>
                  <div className="relative">
                    <Pencil className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      id="quiz-name"
                      name="name"
                      value={displayName}
                      onChange={(e) => {
                        setNameValue(e.target.value);
                        setNameTouched(e.target.value !== "");
                      }}
                      maxLength={200}
                      dir={dir}
                      className="h-10 w-full rounded-lg border border-input bg-background pe-3 ps-8 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </div>
                </div>

                <SubmitButton
                  size="lg"
                  className="h-12 w-full gap-2 text-base"
                  disabled={availableCount === 0}
                  pendingLabel={t.creating}
                >
                  <Play className="h-4 w-4 fill-current" />
                  {t.createQuiz}
                </SubmitButton>
                {blockedReason && <p className="text-center text-xs text-muted-foreground">{blockedReason}</p>}
              </div>
            </div>
          </aside>

          <MobileActionBar
            summary={
              <>
                <p className="font-semibold">
                  <span className="tabular-nums">{finalCount}</span> {t.summaryQuestions}
                </p>
                <p className="truncate text-xs text-muted-foreground">{blockedReason ?? sourceLabel}</p>
              </>
            }
          >
            <SubmitButton
              size="lg"
              className="h-11 shrink-0 gap-2 px-5"
              disabled={availableCount === 0}
              pendingLabel={t.creating}
            >
              <Play className="h-4 w-4 fill-current" />
              {t.createQuizShort}
            </SubmitButton>
          </MobileActionBar>
        </div>
      )}
    </div>
  );
}
