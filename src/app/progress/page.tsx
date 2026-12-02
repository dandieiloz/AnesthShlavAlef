import { db } from "@/lib/db";
import { requireCompletedProfile } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getLocale } from "@/lib/locale";
import { getDictionary } from "@/lib/i18n";
import { getTranslatedFields } from "@/lib/translate";
import { getExamPlanData } from "@/lib/exam-plan";
import { getUserProgress } from "@/lib/user-progress";
import { getActivityHeatmap, getCurrentStreak } from "@/lib/activity";
import { getHospitalActivity24h } from "@/lib/community-stats";
import { ProgressBarFull } from "@/components/progress/ProgressBarFull";
import { ActivityHeatmap } from "@/components/charts/ActivityHeatmap";
import { ExamPlanSection } from "./ExamPlanSection";
import { ChapterTable, masteryOf, MASTERY_BADGE_CLASS, SOLID_MIN_ACCURACY, SOLID_MIN_SEEN, type ChapterStatRow, type Mastery } from "./ChapterTable";
import { questionAccessWhere, hasUsableAnswerWhere } from "@/lib/plan";
import { Badge } from "@/components/ui/badge";
import { ScoreConfidenceOverview } from "./ScoreConfidenceOverview";
import { HospitalPieChart, type HospitalSlice } from "./HospitalPieChart";
import { CheckCircle2, TrendingUp, BookOpen, Flame } from "lucide-react";

export const dynamic = "force-dynamic";

const TOP_HOSPITALS = 8;

export default async function ProgressPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireCompletedProfile();
  const locale = await getLocale();
  const dict = getDictionary(locale);
  const t = dict.progressPage;
  const sp = await searchParams;
  const isAdmin = me.role === "ADMIN";

  const [plan, level, heatmap, attempts, hospitalRows, chapters, poolRows] = await Promise.all([
    getExamPlanData(me),
    getUserProgress(me.id),
    getActivityHeatmap(me.id, 120),
    db.attempt.findMany({
      where: { userId: me.id },
      // Newest first: the first row per question is its latest answer.
      orderBy: { createdAt: "desc" },
      select: { questionId: true, isCorrect: true, question: { select: { chapterId: true } } },
    }),
    isAdmin ? getHospitalActivity24h() : Promise.resolve([]),
    db.chapter.findMany({ select: { id: true, number: true, title: true, learningUsefulnessIndex: true } }),
    questionAccessWhere(me).then((gate) =>
      db.question.groupBy({
        by: ["chapterId"],
        where: { AND: [gate, hasUsableAnswerWhere] },
        _count: { _all: true },
      }),
    ),
  ]);

  // Accuracy counts each question once, by its latest answer, so redoing a
  // question many times doesn't skew a chapter. The all-attempts figure stays
  // as a secondary hint.
  const totalAttempts = attempts.length;
  const allAttemptsAccuracy =
    totalAttempts === 0 ? 0 : Math.round((attempts.filter((a) => a.isCorrect).length / totalAttempts) * 100);
  const latest = new Map<number, { isCorrect: boolean; chapterId: number }>();
  for (const a of attempts) {
    if (!latest.has(a.questionId)) latest.set(a.questionId, { isCorrect: a.isCorrect, chapterId: a.question.chapterId });
  }
  const latestCorrect = [...latest.values()].filter((a) => a.isCorrect).length;
  const accuracy = latest.size === 0 ? 0 : Math.round((latestCorrect / latest.size) * 100);

  const seenByChapter = new Map<number, { seen: number; correct: number }>();
  for (const a of latest.values()) {
    const row = seenByChapter.get(a.chapterId) ?? { seen: 0, correct: 0 };
    row.seen++;
    if (a.isCorrect) row.correct++;
    seenByChapter.set(a.chapterId, row);
  }
  const poolByChapter = new Map(poolRows.map((r) => [r.chapterId, r._count._all]));

  // Mastery across every chapter that has questions; the table lists only
  // chapters the user has started.
  const masteryCounts: Record<Mastery, number> = { solid: 0, learning: 0, notStarted: 0 };
  const started = [];
  for (const ch of chapters) {
    const pool = poolByChapter.get(ch.id) ?? 0;
    const s = seenByChapter.get(ch.id);
    if (!s) {
      if (pool > 0) masteryCounts.notStarted++;
      continue;
    }
    const acc = Math.round((s.correct / s.seen) * 100);
    const mastery = masteryOf(s.seen, acc, pool);
    masteryCounts[mastery]++;
    started.push({ ch, pool, ...s, acc, mastery });
  }
  const translatedTitles = await Promise.all(
    started.map(({ ch }) => getTranslatedFields("Chapter", `n:${ch.number}`, { title: ch.title }, locale)),
  );
  const chapterRows: ChapterStatRow[] = started.map((r, i) => ({
    chapterNumber: r.ch.number,
    title: translatedTitles[i].title,
    seen: r.seen,
    pool: r.pool,
    correct: r.correct,
    accuracy: r.acc,
    mastery: r.mastery,
    usefulness: r.ch.learningUsefulnessIndex,
  }));

  const streak = getCurrentStreak(heatmap);
  const accuracyColor = latest.size === 0
    ? "text-muted-foreground"
    : accuracy >= 70 ? "text-success" : accuracy >= 50 ? "text-warning" : "text-destructive";

  // Admin-only: community activity by hospital (last 24h).
  let hospitalChartData: HospitalSlice[] = hospitalRows
    .map((r) => ({ name: r.hospitalName ?? dict.dashboard.hospitalChartNoHospital, value: r.solved }))
    .filter((d) => d.value > 0)
    .sort((a, b) => b.value - a.value);
  if (hospitalChartData.length > TOP_HOSPITALS) {
    const other = hospitalChartData.slice(TOP_HOSPITALS).reduce((s, d) => s + d.value, 0);
    hospitalChartData = [...hospitalChartData.slice(0, TOP_HOSPITALS), { name: dict.dashboard.hospitalChartOther, value: other }];
  }

  return (
    <div className="space-y-8 animate-fade-in sm:space-y-10">
      <div>
        <h1 className="font-display text-2xl font-bold">{t.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      {level && <ProgressBarFull progress={level} t={dict.progress} />}

      {/* Overview */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label={t.uniqueAnswered}
          value={plan.uniqueAttempted.toLocaleString(locale)}
          hint={t.ofPool(plan.poolWithAnswer)}
          icon={CheckCircle2}
          colorClass="text-primary"
        />
        <StatCard
          label={t.accuracy}
          value={latest.size === 0 ? "—" : `${accuracy}%`}
          hint={latest.size === 0 ? t.accuracyHint : `${t.accuracyHint} · ${t.accuracyAllAttempts(allAttemptsAccuracy)}`}
          icon={TrendingUp}
          colorClass={accuracyColor}
        />
        <StatCard
          label={t.chapters}
          value={plan.chaptersCovered}
          hint={t.ofChapters(plan.chaptersTotal)}
          icon={BookOpen}
          colorClass="text-primary"
        />
        <StatCard
          label={t.streak}
          value={streak}
          hint={t.streakHint}
          icon={Flame}
          colorClass={streak > 0 ? "text-orange-500" : "text-muted-foreground"}
        />
      </section>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">{t.activityTitle}</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto pb-4" dir="ltr">
          {totalAttempts === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">{dict.dashboard.noActivity}</p>
          ) : (
            <ActivityHeatmap data={heatmap} />
          )}
        </CardContent>
      </Card>

      {/* Exam plan */}
      <section id="plan" className="scroll-mt-20 space-y-3">
        <h2 className="font-display text-lg font-semibold">{t.planTitle}</h2>
        <ExamPlanSection plan={plan} locale={locale} />
      </section>

      {/* Chapters */}
      <section id="chapters" className="scroll-mt-20 space-y-3">
        <div className="space-y-2">
          <h2 className="font-display text-lg font-semibold">{dict.dashboard.byChapter}</h2>
          {latest.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(["solid", "learning", "notStarted"] as const).map((m) => (
                <Badge key={m} className={`gap-1 tabular-nums ${MASTERY_BADGE_CLASS[m]}`}>
                  {dict.dashboard.mastery[m]}
                  <span className="font-bold">{masteryCounts[m]}</span>
                </Badge>
              ))}
              <span className="text-muted-foreground">{dict.dashboard.masteryHint(SOLID_MIN_SEEN, SOLID_MIN_ACCURACY)}</span>
            </div>
          )}
        </div>
        <ChapterTable rows={chapterRows} locale={locale} basePath="/progress" searchParams={sp} />
      </section>

      {/* Clinical scores */}
      <section className="space-y-3">
        <ScoreConfidenceOverview userId={me.id} locale={locale} />
      </section>

      {isAdmin && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{dict.dashboard.hospitalChartTitle}</CardTitle>
            <p className="text-xs text-muted-foreground">{dict.dashboard.hospitalChartSubtitle}</p>
          </CardHeader>
          <CardContent className="p-3 pt-0">
            {hospitalChartData.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{dict.dashboard.hospitalChartEmpty}</p>
            ) : (
              <HospitalPieChart data={hospitalChartData} questionsLabel={dict.dashboard.hospitalChartQuestions} />
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  colorClass,
}: {
  label: string;
  value: string | number;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  colorClass: string;
}) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>{label}</span>
          <Icon className={`h-4 w-4 ${colorClass}`} />
        </div>
        <p className={`font-display text-2xl font-bold tabular-nums sm:text-3xl ${colorClass}`}>{value}</p>
        <p className="text-[11px] text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}
