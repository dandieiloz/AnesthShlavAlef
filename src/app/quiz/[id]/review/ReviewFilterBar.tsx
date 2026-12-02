"use client";

import { useEffect, useState } from "react";
import { Bookmark, CircleHelp, List, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export type ReviewFilter = "all" | "wrong" | "unsure" | "bookmarked";

/** Unsure marks from a full-mode run, saved by QuizRunner on submit (they are not stored server-side). */
export const UNSURE_STORAGE_PREFIX = "quizUnsure:";

/**
 * Filter chips for the review list. The server renders every question card
 * (`[data-review-item]` inside `[data-review-list]`); this sets the list's
 * `data-filter` and globals.css hides the cards that don't match, so
 * switching is instant and keeps each question's original number.
 */
export function ReviewFilterBar({
  quizId,
  initialFilter,
  counts,
  labels,
}: {
  quizId: number;
  initialFilter: ReviewFilter;
  counts: { all: number; wrong: number; bookmarked: number };
  labels: {
    filtersLabel: string;
    all: string;
    wrong: string;
    unsure: string;
    bookmarked: string;
    empty: string;
    allCorrect: string;
  };
}) {
  const [filter, setFilter] = useState<ReviewFilter>(initialFilter);
  const [unsureIds, setUnsureIds] = useState<number[]>([]);

  // Load this quiz's unsure marks once; tag the matching cards.
  useEffect(() => {
    let ids: number[] = [];
    try {
      const raw = window.localStorage.getItem(UNSURE_STORAGE_PREFIX + quizId);
      if (raw) ids = (JSON.parse(raw) as unknown[]).filter((x): x is number => typeof x === "number");
    } catch {
      /* ignore storage errors */
    }
    const set = new Set(ids);
    let present = 0;
    document.querySelectorAll<HTMLElement>("[data-review-list] > [data-review-item]").forEach((el) => {
      const on = set.has(Number(el.dataset.qid));
      if (on) present++;
      el.toggleAttribute("data-unsure", on);
    });
    if (present > 0) setUnsureIds(ids);
    else setFilter((f) => (f === "unsure" ? "all" : f));
  }, [quizId]);

  // Apply the filter to the list and keep it in the URL (survives back/refresh).
  useEffect(() => {
    const list = document.querySelector<HTMLElement>("[data-review-list]");
    if (list) list.dataset.filter = filter;
    const url = new URL(window.location.href);
    url.searchParams.delete("wrong");
    if (filter === "all") url.searchParams.delete("filter");
    else url.searchParams.set("filter", filter);
    window.history.replaceState(window.history.state, "", url);
  }, [filter]);

  const unsureCount = unsureIds.length;
  const chips: { key: ReviewFilter; label: string; count: number; icon: typeof List; activeClass: string }[] = [
    { key: "all", label: labels.all, count: counts.all, icon: List, activeClass: "border-primary bg-primary text-primary-foreground" },
    { key: "wrong", label: labels.wrong, count: counts.wrong, icon: XCircle, activeClass: "border-destructive bg-destructive text-white" },
    ...(unsureCount > 0
      ? [{ key: "unsure" as const, label: labels.unsure, count: unsureCount, icon: CircleHelp, activeClass: "border-orange-500 bg-orange-500 text-white" }]
      : []),
    { key: "bookmarked", label: labels.bookmarked, count: counts.bookmarked, icon: Bookmark, activeClass: "border-amber-500 bg-amber-500 text-white" },
  ];
  const current = chips.find((c) => c.key === filter);
  const currentCount = current?.count ?? 0;

  return (
    <div className="space-y-3">
      <div className="sticky top-14 z-20 -mx-4 bg-background/95 px-4 py-2 backdrop-blur-md">
        <div role="radiogroup" aria-label={labels.filtersLabel} className="flex flex-wrap gap-2">
          {chips.map(({ key, label, count, icon: Icon, activeClass }) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setFilter(key)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active ? activeClass : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
                <span className={cn("tabular-nums", active ? "opacity-90" : "opacity-70")}>{count}</span>
              </button>
            );
          })}
        </div>
      </div>
      {currentCount === 0 && (
        <p role="status" className="rounded-lg border bg-card py-12 text-center text-sm text-muted-foreground">
          {filter === "wrong" ? labels.allCorrect : labels.empty}
        </p>
      )}
    </div>
  );
}
