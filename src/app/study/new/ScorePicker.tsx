"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { CheckCheck, Eraser, History, Minus, Play, Plus, Wand2, X } from "lucide-react";
import { getDictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/locale";
import type { ConfidenceLevel } from "@/lib/scores/types";
import { SCORE_SYSTEMS, scoresByCategory } from "@/lib/scores/registry";
import { cn } from "@/lib/utils";
import { CheckDot, MobileActionBar, Section } from "./parts";

/** localStorage key holding the user's last picker selection (scores + count). */
const LAST_CONFIG_KEY = "score-drill:last-config";
/** Prefix the drill runner uses for its per-exam sessionStorage snapshots. */
const DRILL_PREFIX = "score-drill:";
const COUNT_PRESETS = [5, 10, 20] as const;
const MAX_COUNT = 50;

type ResumableDrill = { ids: string[]; count: number; step: number };

/**
 * Scan sessionStorage for the most recently-updated in-progress score drill so
 * the picker can offer to continue it. Keys are `score-drill:<sortedIds>:<count>`
 * and the value carries step/finished/updatedAt. Returns null when nothing is
 * resumable (no entry, all finished, or storage unavailable).
 */
function findResumableDrill(validIds: Set<string>): ResumableDrill | null {
  let best: { drill: ResumableDrill; updatedAt: number } | null = null;
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (!key || !key.startsWith(DRILL_PREFIX) || key === LAST_CONFIG_KEY) continue;
      const rest = key.slice(DRILL_PREFIX.length);
      const lastColon = rest.lastIndexOf(":");
      if (lastColon <= 0) continue;
      const ids = rest
        .slice(0, lastColon)
        .split(",")
        .filter((id) => validIds.has(id));
      const count = Number(rest.slice(lastColon + 1));
      if (ids.length === 0 || !Number.isFinite(count)) continue;

      const raw = sessionStorage.getItem(key);
      if (!raw) continue;
      const saved = JSON.parse(raw) as {
        step?: unknown;
        revealed?: unknown;
        finished?: unknown;
        updatedAt?: unknown;
      };
      const step = Number(saved.step);
      if (saved.finished || !Number.isFinite(step) || step >= count) continue;
      // Only offer to resume once the user has actually made progress.
      if (step <= 0 && saved.revealed !== true) continue;

      const updatedAt = Number(saved.updatedAt) || 0;
      if (!best || updatedAt > best.updatedAt) {
        best = { drill: { ids, count, step }, updatedAt };
      }
    }
  } catch {
    return null;
  }
  return best?.drill ?? null;
}

const CONFIDENCE_STYLE: Record<ConfidenceLevel | "UNRATED", string> = {
  CONFIDENT: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  OK: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  WEAK: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  UNRATED: "bg-muted text-muted-foreground",
};

function confidenceLabel(level: ConfidenceLevel | undefined, t: ReturnType<typeof getDictionary>["scores"]) {
  switch (level) {
    case "CONFIDENT":
      return t.confident;
    case "OK":
      return t.ok;
    case "WEAK":
      return t.weak;
    default:
      return t.unrated;
  }
}

export function ScorePicker({
  locale,
  confidence,
}: {
  locale: Locale;
  confidence: Record<string, ConfidenceLevel>;
}) {
  const dict = getDictionary(locale);
  const t = dict.scores;
  const tn = dict.studyNew;
  const router = useRouter();
  const groups = useMemo(() => scoresByCategory(), []);
  const allIds = useMemo(() => SCORE_SYSTEMS.map((s) => s.id), []);

  const [selected, setSelected] = useState<Set<string>>(() => new Set(allIds));
  const [count, setCount] = useState(10);
  const [hydrated, setHydrated] = useState(false);
  const [resume, setResume] = useState<ResumableDrill | null>(null);
  const [starting, setStarting] = useState(false);

  // Restore the last selection and detect an unfinished drill. Client-only.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LAST_CONFIG_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as { ids?: unknown; count?: unknown };
        const validSet = new Set(allIds);
        const ids = Array.isArray(saved.ids)
          ? saved.ids.filter((id): id is string => typeof id === "string" && validSet.has(id))
          : [];
        if (ids.length > 0) setSelected(new Set(ids));
        const c = Number(saved.count);
        if (Number.isFinite(c)) setCount(Math.min(MAX_COUNT, Math.max(1, Math.round(c))));
      }
    } catch {
      // Ignore corrupt/unavailable storage — keep defaults.
    }
    setResume(findResumableDrill(new Set(allIds)));
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist the selection whenever it changes so the next visit reopens here.
  useEffect(() => {
    if (!hydrated) return;
    try {
      const ids = allIds.filter((id) => selected.has(id));
      localStorage.setItem(LAST_CONFIG_KEY, JSON.stringify({ ids, count }));
    } catch {
      // Best-effort persistence.
    }
  }, [hydrated, selected, count, allIds]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleGroup(ids: string[]) {
    setSelected((prev) => {
      const allOn = ids.every((id) => prev.has(id));
      const next = new Set(prev);
      ids.forEach((id) => (allOn ? next.delete(id) : next.add(id)));
      return next;
    });
  }

  function selectWeak() {
    setSelected(new Set(allIds.filter((id) => confidence[id] === "WEAK" || confidence[id] === undefined)));
  }

  function go(ids: string[], n: number) {
    setStarting(true);
    const params = new URLSearchParams({ scores: ids.join(","), count: String(n) });
    router.push(`/study/scores?${params.toString()}`);
  }

  function start() {
    if (selected.size === 0) return;
    go(
      allIds.filter((id) => selected.has(id)),
      count,
    );
  }

  const canStart = selected.size > 0 && !starting;

  const startButton = (className: string, label: string) => (
    <Button type="button" size="lg" className={className} onClick={start} disabled={!canStart}>
      <Play className="h-4 w-4 fill-current" />
      {label}
    </Button>
  );

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_22rem] xl:gap-6">
      <div className="min-w-0 animate-fade-in space-y-5">
        {resume && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/5 px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <History className="h-[18px] w-[18px]" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold">{t.resumeTitle}</p>
                <p className="text-xs text-muted-foreground">{t.resumeProgress(resume.step + 1, resume.count)}</p>
              </div>
            </div>
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={() => go(resume.ids, resume.count)}>
                {t.resumeDrill}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setResume(null)} aria-label={t.dismissResume}>
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}

        <Section
          step={1}
          title={t.chooseScores}
          hint={t.practiceWeakHint}
          action={
            <span
              className={cn(
                "rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums",
                selected.size > 0 ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
              )}
            >
              {t.selectedCount(selected.size)}
            </span>
          }
        >
          <div className="mb-4 flex flex-wrap items-center gap-1.5">
            <Button type="button" variant="outline" size="sm" onClick={selectWeak} className="gap-1.5">
              <Wand2 className="h-3.5 w-3.5" />
              {t.practiceWeak}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set(allIds))} className="gap-1.5">
              <CheckCheck className="h-3.5 w-3.5" />
              {t.selectAll}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelected(new Set())}
              disabled={selected.size === 0}
              className="gap-1.5"
            >
              <Eraser className="h-3.5 w-3.5" />
              {t.clearAll}
            </Button>
          </div>

          <div className="space-y-5">
            {groups.map((group) => {
              const ids = group.scores.map((s) => s.id);
              const onCount = ids.filter((id) => selected.has(id)).length;
              return (
                <div key={group.category.id} className="space-y-2">
                  <button
                    type="button"
                    onClick={() => toggleGroup(ids)}
                    className="flex w-full items-center justify-between gap-2 text-start"
                  >
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {group.category.label[locale]}
                    </h3>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {onCount}/{ids.length}
                    </span>
                  </button>
                  <ul role="list" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {group.scores.map((score) => {
                      const level = confidence[score.id];
                      const checked = selected.has(score.id);
                      return (
                        <li key={score.id}>
                          <label
                            className={cn(
                              "flex h-full cursor-pointer items-center gap-3 rounded-lg border p-3 transition-all active:scale-[0.99] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                              checked
                                ? "border-primary bg-primary/[0.07] shadow-sm"
                                : "bg-background hover:border-primary/40 hover:bg-muted/40",
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggle(score.id)}
                              className="sr-only"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold">{score.abbrev}</span>
                                <span
                                  className={cn(
                                    "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                                    CONFIDENCE_STYLE[level ?? "UNRATED"],
                                  )}
                                >
                                  {confidenceLabel(level, t)}
                                </span>
                              </span>
                              <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                                {score.name[locale]}
                              </span>
                            </span>
                            <CheckDot checked={checked} />
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </Section>

        <Section step={2} title={t.scoreCount}>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
            <div role="radiogroup" aria-label={t.scoreCount} className="flex flex-1 gap-1 rounded-lg border bg-muted/50 p-1">
              {COUNT_PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={count === n}
                  onClick={() => setCount(n)}
                  className={cn(
                    "flex h-10 flex-1 items-center justify-center rounded-md text-sm font-semibold tabular-nums transition-all",
                    count === n ? "bg-primary text-primary-foreground shadow-sm" : "text-foreground/80 hover:bg-background",
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
            <div
              className={cn(
                "flex h-12 items-center justify-between gap-1 rounded-lg border p-1 sm:w-40",
                !(COUNT_PRESETS as readonly number[]).includes(count) ? "border-primary ring-1 ring-primary" : "bg-background",
              )}
            >
              <button
                type="button"
                onClick={() => setCount((c) => Math.max(1, c - 1))}
                disabled={count <= 1}
                aria-label="-1"
                className="flex h-full w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
              >
                <Minus className="h-4 w-4" />
              </button>
              <input
                id="score-count"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_COUNT}
                value={count}
                aria-label={t.scoreCount}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n > 0) setCount(Math.min(MAX_COUNT, Math.round(n)));
                }}
                dir="ltr"
                className="h-full w-full min-w-0 bg-transparent text-center text-sm font-semibold tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
              <button
                type="button"
                onClick={() => setCount((c) => Math.min(MAX_COUNT, c + 1))}
                disabled={count >= MAX_COUNT}
                aria-label="+1"
                className="flex h-full w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
        </Section>
      </div>

      {/* Summary */}
      <aside className="lg:sticky lg:top-20">
        <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
          <div className="border-b bg-gradient-to-br from-primary/15 via-primary/5 to-transparent p-4 sm:p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">{tn.summaryTitle}</p>
            <div className="mt-2 flex items-baseline gap-2">
              <span key={count} className="animate-fade-in font-display text-4xl font-bold tabular-nums leading-none">
                {count}
              </span>
              <span className="text-sm text-muted-foreground">{tn.summaryQuestions}</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t.subtitle}</p>
          </div>
          <div className="space-y-3 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">{tn.summarySource}</span>
              <span className="font-medium">{t.selectedCount(selected.size)}</span>
            </div>
            {startButton("h-12 w-full gap-2 text-base", selected.size === 0 ? t.noScoresSelected : t.startDrill)}
          </div>
        </div>
      </aside>

      <MobileActionBar
        summary={
          <>
            <p className="font-semibold">
              <span className="tabular-nums">{count}</span> {tn.summaryQuestions}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {selected.size === 0 ? t.noScoresSelected : t.selectedCount(selected.size)}
            </p>
          </>
        }
      >
        {startButton("h-11 shrink-0 gap-2 px-5", t.startDrill)}
      </MobileActionBar>
    </div>
  );
}
