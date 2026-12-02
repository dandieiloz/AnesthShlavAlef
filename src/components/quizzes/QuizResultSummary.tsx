import type { ReactNode } from "react";
import { PartyPopper, RotateCcw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { SubmitButton } from "@/components/SubmitButton";
import { createRedoMistakesQuizAction } from "@/app/(user)/review-quiz-actions";
import type { Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type ChapterResult = { number: number; title: string; correct: number; total: number };

/** Chapters shown in the breakdown, weakest first. */
const MAX_CHAPTERS = 6;

export function groupResultsByChapter(
  entries: { chapter: { number: number; title: string }; isCorrect: boolean }[],
): ChapterResult[] {
  const map = new Map<number, ChapterResult>();
  for (const e of entries) {
    const row = map.get(e.chapter.number) ?? { number: e.chapter.number, title: e.chapter.title, correct: 0, total: 0 };
    row.total++;
    if (e.isCorrect) row.correct++;
    map.set(e.chapter.number, row);
  }
  return [...map.values()].sort((a, b) => a.correct / a.total - b.correct / b.total || b.total - a.total);
}

function tone(pct: number) {
  return pct >= 70 ? "text-success" : pct >= 50 ? "text-amber-500" : "text-destructive";
}
function barTone(pct: number) {
  return pct >= 70 ? "bg-success" : pct >= 50 ? "bg-amber-500" : "bg-destructive";
}

function AccuracyRing({ pct }: { pct: number }) {
  const r = 40;
  const c = 2 * Math.PI * r;
  return (
    <div className={cn("relative h-24 w-24 shrink-0", tone(pct))}>
      <svg viewBox="0 0 96 96" className="h-full w-full -rotate-90" aria-hidden>
        <circle cx="48" cy="48" r={r} fill="none" strokeWidth="8" className="stroke-muted" />
        <circle
          cx="48"
          cy="48"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-display text-2xl font-bold tabular-nums">
        {pct}%
      </span>
    </div>
  );
}

/**
 * End-of-quiz result card: accuracy ring, weakest-first chapter breakdown and
 * a one-tap "practice my mistakes again" quiz. Extra actions go in `children`.
 */
export function QuizResultSummary({
  quizId,
  correct,
  total,
  chapters,
  t,
  chapterLabel,
  children,
}: {
  quizId: number;
  correct: number;
  total: number;
  chapters: ChapterResult[];
  t: Dictionary["quiz"];
  chapterLabel: string;
  children?: ReactNode;
}) {
  const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
  const wrong = total - correct;
  const shown = chapters.slice(0, MAX_CHAPTERS);
  return (
    <Card className="overflow-hidden">
      <CardContent className="space-y-5 p-5 sm:p-6">
        <div className="flex items-center gap-5">
          <AccuracyRing pct={pct} />
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-medium text-muted-foreground">{t.accuracy}</p>
            <p className="font-display text-xl font-bold">{t.correctOfTotal(correct, total)}</p>
            {wrong === 0 && total > 0 && (
              <p className="flex items-center gap-1.5 text-sm font-medium text-success">
                <PartyPopper className="h-4 w-4" />
                {t.perfectRun}
              </p>
            )}
          </div>
        </div>

        {shown.length > 1 && (
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-muted-foreground">{t.byChapter}</p>
            <ul className="space-y-2">
              {shown.map((c) => {
                const cp = Math.round((c.correct / c.total) * 100);
                return (
                  <li key={c.number} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate" dir="auto">
                        <span className="text-muted-foreground">
                          {chapterLabel} {c.number} ·{" "}
                        </span>
                        {c.title}
                      </span>
                      <span className={cn("shrink-0 tabular-nums text-xs font-semibold", tone(cp))}>
                        {c.correct}/{c.total}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div className={cn("h-full rounded-full", barTone(cp))} style={{ width: `${Math.max(cp, 2)}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {wrong > 0 && (
            <form action={createRedoMistakesQuizAction} className="sm:flex-1">
              <input type="hidden" name="quizId" value={quizId} />
              <SubmitButton size="lg" className="w-full gap-2">
                <RotateCcw className="h-4 w-4" />
                {t.redoMistakes(wrong)}
              </SubmitButton>
            </form>
          )}
          {children}
        </div>
      </CardContent>
    </Card>
  );
}
