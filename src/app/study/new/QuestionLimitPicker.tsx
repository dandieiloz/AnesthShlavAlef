"use client";
import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { getDictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/locale";
import { cn } from "@/lib/utils";

const PRESETS = [10, 20, 50] as const;

/** Number of questions the quiz will actually get for a requested limit. */
export function effectiveQuestionCount(limit: number | null, available: number): number {
  return limit === null ? available : Math.min(limit, available);
}

/**
 * Controlled question-count picker. `limit === null` means "all available".
 * Posts `questionLimit` (clamped to what's available) with the form.
 */
export function QuestionLimitPicker({
  limit,
  onChange,
  availableCount,
  locale,
}: {
  limit: number | null;
  onChange: (next: number | null) => void;
  availableCount: number;
  locale: Locale;
}) {
  const t = getDictionary(locale).studyNew;
  // While the custom box is focused, show exactly what was typed (so typing
  // "100" isn't interrupted when "10" momentarily matches a preset).
  const [draft, setDraft] = useState<string | null>(null);
  const isPreset = limit !== null && (PRESETS as readonly number[]).includes(limit);
  const isCustom = limit !== null && !isPreset;
  const effective = effectiveQuestionCount(limit, availableCount);
  const clamped = limit !== null && availableCount > 0 && limit > availableCount;
  const stepperValue = limit ?? availableCount;

  function step(delta: number) {
    const base = limit ?? availableCount;
    const next = Math.max(1, base + delta);
    onChange(availableCount > 0 ? Math.min(next, availableCount) : next);
  }

  const pill = (active: boolean) =>
    cn(
      "flex h-10 min-w-0 flex-1 items-center justify-center rounded-md px-3 text-sm font-semibold tabular-nums transition-all",
      "disabled:cursor-not-allowed disabled:opacity-35",
      active ? "bg-primary text-primary-foreground shadow-sm" : "text-foreground/80 hover:bg-background",
    );

  return (
    <div className="space-y-2.5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
        <div role="radiogroup" aria-label={t.questionCount} className="flex flex-1 gap-1 rounded-lg border bg-muted/50 p-1">
          {PRESETS.map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={limit === n}
              disabled={availableCount > 0 && n > availableCount}
              onClick={() => onChange(n)}
              className={pill(limit === n)}
            >
              {n}
            </button>
          ))}
          <button
            type="button"
            role="radio"
            aria-checked={limit === null}
            onClick={() => onChange(null)}
            className={pill(limit === null)}
          >
            {t.allLimit}
            <span className={cn("ms-1 text-xs font-medium", limit === null ? "opacity-80" : "text-muted-foreground")}>
              {availableCount}
            </span>
          </button>
        </div>

        {/* Custom stepper */}
        <div
          className={cn(
            "flex h-12 items-center justify-between gap-1 rounded-lg border p-1 sm:w-40",
            isCustom ? "border-primary ring-1 ring-primary" : "bg-background",
          )}
        >
          <button
            type="button"
            onClick={() => step(-1)}
            disabled={stepperValue <= 1}
            aria-label="-1"
            className="flex h-full w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
          >
            <Minus className="h-4 w-4" />
          </button>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={availableCount || undefined}
            aria-label={t.customLimit}
            value={draft ?? (isCustom ? String(limit) : "")}
            placeholder={t.customLimitShort}
            onFocus={() => setDraft(isCustom ? String(limit) : "")}
            onBlur={() => setDraft(null)}
            onChange={(e) => {
              setDraft(e.target.value);
              const n = parseInt(e.target.value, 10);
              if (Number.isFinite(n) && n > 0) onChange(n);
            }}
            dir="ltr"
            className="h-full w-full min-w-0 bg-transparent text-center text-sm font-semibold tabular-nums placeholder:font-normal placeholder:text-muted-foreground focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          <button
            type="button"
            onClick={() => step(1)}
            disabled={availableCount > 0 && stepperValue >= availableCount}
            aria-label="+1"
            className="flex h-full w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {clamped && (
        <p className="text-xs text-amber-700 dark:text-amber-400">{t.overLimit(availableCount)}</p>
      )}

      {limit !== null && <input type="hidden" name="questionLimit" value={availableCount > 0 ? effective : limit} />}
    </div>
  );
}
