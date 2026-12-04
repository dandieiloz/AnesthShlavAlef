import Link from "next/link";
import { db } from "@/lib/db";
import { requireCompletedProfile } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { getLocale, getContentLocale, type Locale } from "@/lib/locale";
import { getDictionary } from "@/lib/i18n";
import { getQuizRows } from "@/lib/quiz-rows";
import { getExamPlanData, type ExamPlanData } from "@/lib/exam-plan";
import type { PaceStatus } from "@/lib/schedule";
import { getMyQuestionCounts } from "@/lib/my-questions";
import { getActivityHeatmap, getCurrentStreak } from "@/lib/activity";
import { getHospitalActivity24h, summarizeCommunity } from "@/lib/community-stats";
import { RecentQuizList } from "@/components/quizzes/PracticeList";
import { getSpacedReview } from "@/lib/spaced-review";
import { PlusCircle, RotateCcw, Bookmark, Calculator, Flame, CalendarClock, ChevronLeft, ChevronRight, Brain, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";

/** Quizzes listed under "recent quizzes" on Home. */
const RECENT_QUIZZES = 5;

function residencyLabel(year: number | null, t: { yearLabels: Record<number, string>; yearLabel: (n: number) => string }): string {
  if (!year) return "";
  return t.yearLabels[year] ?? t.yearLabel(year);
}

export default async function HomePage() {
  const me = await requireCompletedProfile();
  const [locale, contentLocale] = await Promise.all([getLocale(), getContentLocale()]);
  const dict = getDictionary(locale);
  const t = dict.homePage;
  const tStudy = dict.study;

  const [dbUser, quizData, plan, counts, heatmap, hospitalRows, spaced] = await Promise.all([
    db.user.findUnique({ where: { id: me.id }, select: { residencyYear: true } }),
    getQuizRows(me),
    getExamPlanData(me),
    getMyQuestionCounts(me, contentLocale),
    getActivityHeatmap(me.id, 120),
    getHospitalActivity24h(),
    getSpacedReview(me),
  ]);

  const { rows: quizRows, totalCount } = quizData;
  // Latest quizzes the user actually worked on (rows are ordered by last activity).
  const recentQuizzes = quizRows.filter((q) => q.answered > 0).slice(0, RECENT_QUIZZES);

  const streak = getCurrentStreak(heatmap);
  const answeredToday = heatmap.at(-1)?.count ?? 0;
  const community = summarizeCommunity(hospitalRows);
  const Chevron = locale === "he" ? ChevronLeft : ChevronRight;

  return (
    <div className="space-y-6 animate-fade-in sm:space-y-8">
      {/* Greeting */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h1 className="font-display text-2xl font-bold">
            {me.name ? tStudy.greeting(me.name.split(" ")[0]) : tStudy.greetingAnon}
          </h1>
          {dbUser?.residencyYear && (
            <Badge variant="secondary" className="px-2.5 py-0.5 text-xs">
              {residencyLabel(dbUser.residencyYear, tStudy)}
            </Badge>
          )}
        </div>
      </div>

      {/* Community activity */}
      <CommunityLine locale={locale} summary={community} emptyText={dict.dashboard.hospitalSummaryEmpty} />

      {/* Today: daily goal, streak, exam countdown, pace */}
      <TodaySection locale={locale} answeredToday={answeredToday} streak={streak} plan={plan} />

      {/* Shortcuts: new quiz full width on phones, then 2×2; one row of five on wide screens */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4 lg:grid-cols-5">
        <Shortcut
          href="/study/new"
          icon={PlusCircle}
          iconClass="bg-primary text-primary-foreground"
          title={t.newQuiz}
          hint={t.quickNewHint}
          chevron={Chevron}
          prominent
          className="col-span-2 md:col-span-4 lg:col-span-1"
        />
        <Shortcut
          href="/study/new?mode=review&source=due"
          icon={Brain}
          iconClass="bg-violet-500/10 text-violet-500"
          title={t.dueTitle}
          hint={
            spaced.dueIds.length > 0
              ? t.quickDueHint(spaced.dueIds.length)
              : spaced.inReview > 0
                ? t.dueClear
                : t.quickDueNone
          }
          count={spaced.dueIds.length}
          chevron={Chevron}
        />
        <Shortcut
          href="/my-questions?tab=wrong"
          icon={RotateCcw}
          iconClass="bg-destructive/10 text-destructive"
          title={t.quickMistakes}
          hint={t.quickMistakesHint(counts.wrong)}
          count={counts.wrong}
          chevron={Chevron}
        />
        <Shortcut
          href="/my-questions?tab=saved"
          icon={Bookmark}
          iconClass="bg-amber-500/10 text-amber-500"
          title={t.quickSaved}
          hint={t.quickSavedHint(counts.saved)}
          count={counts.saved}
          chevron={Chevron}
        />
        <Shortcut
          href="/study/new?mode=scores"
          icon={Calculator}
          iconClass="bg-primary/10 text-primary"
          title={t.quickScores}
          hint={t.quickScoresHint}
          chevron={Chevron}
        />
      </div>

      {/* Recent quizzes */}
      <section className="min-w-0 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">{t.recentQuizzesTitle}</h2>
          {totalCount > 0 && (
            <Link href="/quizzes" className="text-sm font-medium text-primary hover:underline">
              {t.allQuizzes(totalCount)}
            </Link>
          )}
        </div>
        <RecentQuizList quizzes={recentQuizzes} locale={locale} emptyText={t.recentQuizzesEmpty} />
      </section>
    </div>
  );
}

function TodaySection({
  locale,
  answeredToday,
  streak,
  plan,
}: {
  locale: Locale;
  answeredToday: number;
  streak: number;
  plan: ExamPlanData;
}) {
  const dict = getDictionary(locale);
  const t = dict.homePage;
  const ts = dict.schedule;
  const result = plan.result;
  const dailyTarget = result?.questionsPerDay ?? null;
  const pct = dailyTarget ? Math.min(100, Math.round((answeredToday / dailyTarget) * 100)) : 0;
  const done = dailyTarget !== null && answeredToday >= dailyTarget;
  const Chevron = locale === "he" ? ChevronLeft : ChevronRight;

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-4 p-4 sm:p-5">
        {/* Today vs. daily target */}
        <div className="min-w-[12rem] flex-1 space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">{dailyTarget !== null ? t.todayGoalTitle : t.todayTitle}</p>
          <p className="flex items-baseline gap-1.5">
            <span className="font-display text-2xl font-bold leading-none tabular-nums">{answeredToday}</span>
            <span className="text-sm text-muted-foreground">
              {dailyTarget !== null ? t.todayOfGoal(dailyTarget) : t.todayAnswered}
            </span>
          </p>
          {dailyTarget !== null && (
            <>
              <div className="h-1.5 w-full max-w-64 overflow-hidden rounded-full bg-muted">
                <div className={cn("h-full rounded-full", done ? "bg-success" : "bg-primary")} style={{ width: `${pct}%` }} />
              </div>
              <p className={cn("text-xs", done ? "font-medium text-success" : "text-muted-foreground")}>
                {done ? t.todayDone : t.todayLeft(dailyTarget - answeredToday)}
              </p>
            </>
          )}
        </div>

        {/* Main points */}
        <ul className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <li className="flex items-center gap-1.5">
            <Flame className={cn("h-4 w-4", streak > 0 ? "text-orange-500" : "text-muted-foreground")} />
            {t.streak(streak)}
          </li>
          {result && (
            <>
              <li className="flex items-center gap-1.5">
                <CalendarClock className="h-4 w-4 text-primary" />
                {t.daysToExam(result.daysLeft)}
              </li>
              <li className="flex items-center gap-1.5">
                <Badge className={paceBadgeClass(result.paceStatus)}>{ts.paceStatus[result.paceStatus]}</Badge>
                {result.paceStatus !== "notStarted" && (
                  <span className="text-xs text-muted-foreground">{t.pacePerDay(result.recentAvgPerDay, result.requiredPerDay)}</span>
                )}
              </li>
            </>
          )}
        </ul>

        {/* Actions */}
        <div className="flex w-full flex-wrap gap-2 sm:ms-auto sm:w-auto">
          {!result && (
            <Button asChild size="sm" className="gap-1.5">
              <Link href="/progress#plan">
                <CalendarClock className="h-3.5 w-3.5" />
                {t.setPlanCta}
              </Link>
            </Button>
          )}
          <Button asChild size="sm" variant="outline" className="gap-1">
            <Link href="/progress">
              <TrendingUp className="h-3.5 w-3.5" />
              {dict.nav.progress}
              <Chevron className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function paceBadgeClass(status: PaceStatus): string {
  return status === "ahead"
    ? "border-success/30 bg-success/15 text-success"
    : status === "onTrack"
      ? "border-primary/30 bg-primary/15 text-primary"
      : status === "behind"
        ? "border-destructive/30 bg-destructive/15 text-destructive"
        : "border-muted-foreground/20 bg-muted text-muted-foreground";
}


function Shortcut({
  href,
  icon: Icon,
  iconClass,
  title,
  hint,
  count,
  chevron: Chevron,
  prominent = false,
  className,
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  iconClass: string;
  title: string;
  hint: string;
  /** Shown as a badge on phones, where the hint is hidden. */
  count?: number;
  chevron: React.ComponentType<{ className?: string }>;
  /** The main action: highlighted, and laid out in a row at every width. */
  prominent?: boolean;
  className?: string;
}) {
  return (
    <Link href={href} className={cn("group", className)}>
      <Card
        className={cn(
          "h-full transition-colors group-hover:border-primary/40 group-hover:bg-muted/30",
          prominent && "border-primary/40 bg-primary/5 group-hover:bg-primary/10",
        )}
      >
        {/* Phones: icon over title, two across. Wider: icon, title + hint, chevron. */}
        <CardContent
          className={cn(
            "flex h-full gap-2 p-3 sm:gap-3 sm:p-4",
            prominent ? "flex-row items-center text-start" : "flex-col items-center text-center sm:flex-row sm:text-start",
          )}
        >
          <div className={cn("relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full", iconClass)}>
            <Icon className="h-5 w-5" />
            {count !== undefined && count > 0 && (
              <span className="absolute -end-1.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 text-[10px] font-bold tabular-nums text-background ring-2 ring-card sm:hidden">
                {count}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className={cn("font-semibold leading-tight", prominent ? "text-sm" : "text-xs sm:text-sm")}>{title}</p>
            <p className={cn("text-xs text-muted-foreground", prominent ? "line-clamp-1" : "hidden sm:line-clamp-2")}>{hint}</p>
          </div>
          <Chevron
            className={cn(
              "h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-x-0.5 rtl:group-hover:translate-x-0.5",
              !prominent && "hidden sm:block",
            )}
          />
        </CardContent>
      </Card>
    </Link>
  );
}

function CommunityLine({
  locale,
  summary,
  emptyText,
}: {
  locale: Locale;
  summary: { solved: number; residents: number; hospitals: number };
  emptyText: string;
}) {
  const num = (v: number, cls: string) => (
    <span className={cn("font-display font-bold", cls)}>{v.toLocaleString(locale)}</span>
  );
  return (
    <div className="rounded-xl border border-primary/20 bg-gradient-to-l from-primary/10 via-primary/5 to-transparent px-4 py-3">
      {summary.solved === 0 ? (
        <p className="text-center text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <p className="text-center text-sm font-medium leading-relaxed" dir={locale === "he" ? "rtl" : "ltr"}>
          {locale === "he" ? "נפתרו " : "In the last 24 hours, "}
          {num(summary.solved, "text-primary")}
          {locale === "he" ? " שאלות על ידי " : " questions were solved by "}
          {num(summary.residents, "text-success")}
          {locale === "he" ? " מתמחים מ-" : " residents from "}
          {num(summary.hospitals, "text-orange-500")}
          {locale === "he" ? " בתי חולים ב-24 השעות האחרונות" : " hospitals"}
        </p>
      )}
    </div>
  );
}
