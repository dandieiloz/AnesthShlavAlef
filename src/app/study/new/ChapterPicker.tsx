"use client";
import { useMemo, useState } from "react";
import { Search, X, CheckCheck, Eraser } from "lucide-react";
import { usefulnessTone, TONE_DOT_CLASS, toneLabel } from "@/lib/usefulness";
import type { UsefulnessTone } from "@/lib/usefulness";
import { getDictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { CheckDot } from "./parts";

export interface PickerChapter {
  id: number;
  number: number;
  title: string;
  learningUsefulnessIndex: number | null;
  /** Questions available under the current pool options. */
  questionCount: number;
}

const QUICK_TONES: UsefulnessTone[] = ["very-high", "high", "medium", "low"];
const TONE_RANK: Record<UsefulnessTone, number> = { "very-high": 0, high: 1, medium: 2, low: 3, unrated: 4 };

type SortKey = "number" | "importance" | "questions";

export function ChapterPicker({
  chapters,
  selected,
  onChange,
  locale,
}: {
  chapters: PickerChapter[];
  selected: Set<number>;
  onChange: (next: Set<number>) => void;
  locale: Locale;
}) {
  const t = getDictionary(locale).studyNew;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("number");
  const [onlySelected, setOnlySelected] = useState(false);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = chapters.filter((c) => {
      if (onlySelected && !selected.has(c.id)) return false;
      if (!q) return true;
      return String(c.number).includes(q) || c.title.toLowerCase().includes(q);
    });
    const sorted = [...rows];
    if (sort === "importance") {
      sorted.sort(
        (a, b) =>
          TONE_RANK[usefulnessTone(a.learningUsefulnessIndex)] - TONE_RANK[usefulnessTone(b.learningUsefulnessIndex)] ||
          (a.learningUsefulnessIndex ?? 999) - (b.learningUsefulnessIndex ?? 999) ||
          a.number - b.number,
      );
    } else if (sort === "questions") {
      sorted.sort((a, b) => b.questionCount - a.questionCount || a.number - b.number);
    }
    return sorted;
  }, [chapters, query, sort, onlySelected, selected]);

  const toneStats = useMemo(() => {
    const m = new Map<UsefulnessTone, { ids: number[] }>();
    for (const c of chapters) {
      if (c.questionCount === 0) continue;
      const tone = usefulnessTone(c.learningUsefulnessIndex);
      const entry = m.get(tone) ?? { ids: [] };
      entry.ids.push(c.id);
      m.set(tone, entry);
    }
    return m;
  }, [chapters]);

  function toggle(id: number) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  }

  function toggleTone(tone: UsefulnessTone) {
    const ids = toneStats.get(tone)?.ids ?? [];
    if (ids.length === 0) return;
    const allOn = ids.every((id) => selected.has(id));
    const next = new Set(selected);
    ids.forEach((id) => (allOn ? next.delete(id) : next.add(id)));
    onChange(next);
  }

  function selectVisible() {
    const next = new Set(selected);
    visible.forEach((c) => c.questionCount > 0 && next.add(c.id));
    onChange(next);
  }

  function clearAll() {
    onChange(new Set());
    setOnlySelected(false);
  }

  const sortOptions: { key: SortKey; label: string }[] = [
    { key: "number", label: t.sortNumber },
    { key: "importance", label: t.sortImportance },
    { key: "questions", label: t.sortQuestions },
  ];

  return (
    <div className="space-y-3">
      {/* Search + sort */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            placeholder={t.searchPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            dir={locale === "he" ? "rtl" : "ltr"}
            className="h-10 w-full rounded-lg border border-input bg-background ps-9 pe-9 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t.clear}
              className="absolute end-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div
          role="radiogroup"
          aria-label={t.sortLabel}
          className="inline-flex shrink-0 self-start rounded-lg border bg-muted/50 p-0.5 text-xs sm:self-auto"
        >
          {sortOptions.map((o) => (
            <button
              key={o.key}
              type="button"
              role="radio"
              aria-checked={sort === o.key}
              onClick={() => setSort(o.key)}
              className={cn(
                "rounded-md px-3 py-1.5 font-medium transition-colors",
                sort === o.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      {/* Quick-select by importance */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="me-1 text-xs text-muted-foreground">{t.quickSelect}</span>
        {QUICK_TONES.map((tone) => {
          const ids = toneStats.get(tone)?.ids ?? [];
          const on = ids.length > 0 && ids.every((id) => selected.has(id));
          return (
            <button
              key={tone}
              type="button"
              aria-pressed={on}
              disabled={ids.length === 0}
              onClick={() => toggleTone(tone)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40",
                on ? "border-primary bg-primary/10 text-primary" : "bg-background hover:border-primary/40 hover:bg-muted",
              )}
            >
              <span className={cn("h-2 w-2 rounded-full", TONE_DOT_CLASS[tone])} />
              {toneLabel(tone, locale)}
              <span className="tabular-nums text-muted-foreground">{ids.length}</span>
            </button>
          );
        })}
      </div>

      {/* Bulk actions + counter */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={selectVisible}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            {query ? t.selectShown : t.selectAll}
          </button>
          <button
            type="button"
            onClick={clearAll}
            disabled={selected.size === 0}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
          >
            <Eraser className="h-3.5 w-3.5" />
            {t.clear}
          </button>
        </div>
        <button
          type="button"
          aria-pressed={onlySelected}
          disabled={selected.size === 0 && !onlySelected}
          onClick={() => setOnlySelected((v) => !v)}
          className={cn(
            "rounded-full border px-2.5 py-1 font-medium transition-colors disabled:opacity-40",
            onlySelected ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
          )}
        >
          {t.showSelectedOnly}
          {selected.size > 0 && <span className="ms-1 tabular-nums">({selected.size})</span>}
        </button>
      </div>

      {/* Chapter tiles */}
      <div className="-mx-1 max-h-[min(62vh,36rem)] overflow-y-auto overscroll-contain px-1 py-1">
        {visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
            <Search className="h-5 w-5" />
            {t.noChaptersFound}
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="list">
            {visible.map((c) => {
              const tone = usefulnessTone(c.learningUsefulnessIndex);
              const isSelected = selected.has(c.id);
              const disabled = c.questionCount === 0 && !isSelected;
              return (
                <li key={c.id}>
                  <label
                    title={c.title}
                    className={cn(
                      "group relative flex h-full items-center gap-3 overflow-hidden rounded-lg border p-2.5 ps-3.5 transition-all has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                      disabled
                        ? "cursor-not-allowed opacity-45"
                        : "cursor-pointer active:scale-[0.99]",
                      isSelected
                        ? "border-primary bg-primary/[0.07] shadow-sm"
                        : !disabled && "bg-background hover:border-primary/40 hover:bg-muted/40",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={disabled}
                      onChange={() => toggle(c.id)}
                      className="sr-only"
                    />
                    {/* Importance stripe */}
                    <span
                      aria-hidden="true"
                      className={cn("absolute inset-y-0 start-0 w-1", TONE_DOT_CLASS[tone])}
                    />
                    <span
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sm font-bold tabular-nums transition-colors",
                        isSelected ? "bg-primary text-primary-foreground" : "bg-muted text-foreground/80",
                      )}
                    >
                      {c.number}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-sm font-medium leading-snug">{c.title}</span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="tabular-nums">{t.questionsSuffix(c.questionCount)}</span>
                        {tone !== "unrated" && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{toneLabel(tone, locale)}</span>
                          </>
                        )}
                      </span>
                    </span>
                    <CheckDot checked={isSelected} />
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
