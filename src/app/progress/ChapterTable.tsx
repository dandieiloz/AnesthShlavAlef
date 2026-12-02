import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { usefulnessTone, TONE_ROW_CLASS, TONE_BADGE_CLASS, toneLabel } from "@/lib/usefulness";
import { getDictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/locale";
import { cn } from "@/lib/utils";

const CHAPTER_SORT_FIELDS = ["chapter", "title", "seen", "correct", "accuracy", "mastery", "usefulness"] as const;
type ChapterSortField = (typeof CHAPTER_SORT_FIELDS)[number];
type SortOrder = "asc" | "desc";

export type Mastery = "notStarted" | "learning" | "solid";

/** "Solid" needs enough questions seen to mean something, and a high latest-answer accuracy. */
export const SOLID_MIN_SEEN = 10;
export const SOLID_MIN_ACCURACY = 75;

export function masteryOf(seen: number, accuracy: number, pool: number): Mastery {
  if (seen === 0) return "notStarted";
  // Small chapters can't offer 10 questions: then all of them is enough.
  const enough = seen >= Math.min(SOLID_MIN_SEEN, Math.max(pool, 1));
  return enough && accuracy >= SOLID_MIN_ACCURACY ? "solid" : "learning";
}

const MASTERY_RANK: Record<Mastery, number> = { notStarted: 0, learning: 1, solid: 2 };
export const MASTERY_BADGE_CLASS: Record<Mastery, string> = {
  solid: "border-transparent bg-success/15 text-success hover:bg-success/15",
  learning: "border-transparent bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300",
  notStarted: "border-transparent bg-muted text-muted-foreground hover:bg-muted",
};

export interface ChapterStatRow {
  chapterNumber: number;
  title: string;
  /** Distinct questions answered in this chapter. */
  seen: number;
  /** Questions currently available in this chapter. */
  pool: number;
  /** Questions whose latest answer was correct. */
  correct: number;
  /** correct / seen, by latest answer per question. */
  accuracy: number;
  mastery: Mastery;
  usefulness: number | null;
}

function parseSortField(value: unknown): ChapterSortField {
  if (value === "attempts") return "seen"; // old links
  return typeof value === "string" && CHAPTER_SORT_FIELDS.includes(value as ChapterSortField)
    ? (value as ChapterSortField)
    : "chapter";
}

function compareNullableNumber(a: number | null, b: number | null) {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

function barClass(accuracy: number) {
  return accuracy >= 70 ? "bg-success" : accuracy >= 50 ? "bg-warning" : "bg-destructive";
}

/** Per-chapter performance table with server-side (URL) sorting. */
export function ChapterTable({
  rows,
  locale,
  basePath,
  searchParams,
}: {
  rows: ChapterStatRow[];
  locale: Locale;
  basePath: string;
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  const dict = getDictionary(locale);
  const t = dict.dashboard;
  const chapterSort = parseSortField(searchParams?.chapterSort);
  const chapterOrder: SortOrder = searchParams?.chapterOrder === "desc" ? "desc" : "asc";

  const sorted = [...rows].sort((a, b) => {
    let cmp = 0;
    switch (chapterSort) {
      case "chapter":
        cmp = a.chapterNumber - b.chapterNumber;
        break;
      case "title":
        cmp = a.title.localeCompare(b.title, locale);
        break;
      case "seen":
        cmp = a.seen - b.seen;
        break;
      case "correct":
        cmp = a.correct - b.correct;
        break;
      case "accuracy":
        cmp = a.accuracy - b.accuracy;
        break;
      case "mastery":
        cmp = MASTERY_RANK[a.mastery] - MASTERY_RANK[b.mastery] || a.accuracy - b.accuracy;
        break;
      case "usefulness":
        cmp = compareNullableNumber(a.usefulness, b.usefulness);
        break;
    }
    if (cmp === 0) cmp = a.chapterNumber - b.chapterNumber;
    return chapterOrder === "asc" ? cmp : -cmp;
  });

  function sortHref(field: ChapterSortField) {
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(searchParams ?? {})) {
      if (typeof value === "string") next.set(key, value);
    }
    const nextOrder: SortOrder = chapterSort === field ? (chapterOrder === "asc" ? "desc" : "asc") : "asc";
    next.set("chapterSort", field);
    next.set("chapterOrder", nextOrder);
    return `${basePath}?${next.toString()}#chapters`;
  }

  function SortHead({ field, label, className }: { field: ChapterSortField; label: string; className?: string }) {
    const indicator = chapterSort !== field ? "" : chapterOrder === "asc" ? "▲" : "▼";
    return (
      <TableHead className={className}>
        <Link href={sortHref(field)} scroll={false} className="inline-flex items-center justify-center gap-1 hover:text-foreground">
          <span>{label}</span>
          <span aria-hidden="true" className="text-xs">{indicator}</span>
        </Link>
      </TableHead>
    );
  }

  if (rows.length === 0) {
    return (
      <Card>
        <CardContent className="pt-6 text-center text-sm text-muted-foreground">
          {t.noData}
          <Link href="/study/new" className="text-primary hover:underline">{t.startQuiz}</Link>.
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      {/* Phones: one row per chapter, in the same order as the table */}
      <ul className="divide-y rounded-lg border bg-card sm:hidden">
        {sorted.map((row) => {
          const tone = usefulnessTone(row.usefulness);
          return (
            <li key={row.chapterNumber} className={`flex items-center gap-3 p-3 ${TONE_ROW_CLASS[tone]}`}>
              <span className="w-6 shrink-0 text-center font-mono text-sm font-medium text-muted-foreground">{row.chapterNumber}</span>
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="line-clamp-2 text-sm font-medium leading-snug">{row.title}</p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <div className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-muted">
                    <div className={`h-full rounded-full ${barClass(row.accuracy)}`} style={{ width: `${row.accuracy}%` }} />
                  </div>
                  <span className="text-xs tabular-nums">{row.accuracy}%</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {row.correct}/{row.seen}
                  </span>
                  <Badge className={`ms-auto shrink-0 text-[10px] ${MASTERY_BADGE_CLASS[row.mastery]}`}>
                    {t.mastery[row.mastery]}
                  </Badge>
                </div>
              </div>
              <Button asChild variant="ghost" size="sm" className="h-8 shrink-0 px-2 text-xs text-primary">
                <Link href={`/study/new?chapter=${row.chapterNumber}`}>{dict.common.practice}</Link>
              </Button>
            </li>
          );
        })}
      </ul>

      {/* Tablet and up: full sortable table */}
      <div className="hidden overflow-x-auto rounded-lg border sm:block">
        <Table className="min-w-[720px]">
          <TableHeader>
            <TableRow>
              <SortHead field="chapter" label={t.chapterCol} className="w-12 text-center" />
              <SortHead field="title" label={t.titleCol} />
              <SortHead field="seen" label={t.seenCol} className="w-24 text-center" />
              <SortHead field="correct" label={t.correctCol} className="w-16 text-center" />
              <SortHead field="accuracy" label={t.accuracyCol} className="w-28 text-center" />
              <SortHead field="mastery" label={t.masteryCol} className="w-24 text-center" />
              <SortHead field="usefulness" label={t.usefulnessCol} className="w-32 text-center" />
              <TableHead className="w-20 text-center" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((row) => {
              const tone = usefulnessTone(row.usefulness);
              return (
                <TableRow key={row.chapterNumber} className={TONE_ROW_CLASS[tone]}>
                  <TableCell className="text-center font-mono text-sm font-medium">{row.chapterNumber}</TableCell>
                  <TableCell className="font-medium">{row.title}</TableCell>
                  <TableCell className="text-center tabular-nums">
                    <span>{row.seen}</span>
                    {row.pool > 0 && <span className="text-xs text-muted-foreground">/{Math.max(row.pool, row.seen)}</span>}
                  </TableCell>
                  <TableCell className="text-center text-muted-foreground tabular-nums">{row.correct}</TableCell>
                  <TableCell className="text-center">
                    <div className="flex items-center justify-center gap-1.5">
                      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
                        <div
                          className={`h-full rounded-full transition-all ${barClass(row.accuracy)}`}
                          style={{ width: `${row.accuracy}%` }}
                        />
                      </div>
                      <span className="text-xs tabular-nums">{row.accuracy}%</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-center">
                    <Badge className={cn("text-xs", MASTERY_BADGE_CLASS[row.mastery])}>{t.mastery[row.mastery]}</Badge>
                  </TableCell>
                  <TableCell className="text-center">
                    <Badge className={`text-xs ${TONE_BADGE_CLASS[tone]}`}>
                      {toneLabel(tone, locale)}
                      {row.usefulness !== null && <span className="ms-1 opacity-60">({row.usefulness})</span>}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-center">
                    <Button asChild variant="ghost" size="sm" className="h-6 text-xs text-primary">
                      <Link href={`/study/new?chapter=${row.chapterNumber}`}>{dict.common.practice}</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
