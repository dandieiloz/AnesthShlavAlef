"use client";
import type { AttemptLogEntry, AttemptOutcome } from "@/lib/generation-attempts-shared";

const OUTCOME_LABEL: Record<AttemptOutcome, string> = {
  FAILED: "נכשל",
  LOW_QUALITY: "איכות נמוכה",
  STAGED: "הועבר לבדיקה",
  PUBLISHED: "פורסם",
  ACCEPTED: "מועמד אושר",
  DISCARDED: "מועמד נדחה",
  LEGACY: "חולל (לפני התיעוד)",
};

const OUTCOME_CLASS: Record<AttemptOutcome, string> = {
  FAILED: "text-red-700 dark:text-red-400",
  LOW_QUALITY: "text-rose-700 dark:text-rose-400",
  STAGED: "text-purple-700 dark:text-purple-400",
  PUBLISHED: "text-green-700 dark:text-green-400",
  ACCEPTED: "text-green-700 dark:text-green-400",
  DISCARDED: "text-amber-700 dark:text-amber-400",
  LEGACY: "text-muted-foreground",
};

const dateFmt = new Intl.DateTimeFormat("he-IL", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** Generation runs count as tries; accept/discard are admin decisions on a run. */
export function countTries(history: AttemptLogEntry[]): number {
  return history.filter((h) => h.outcome !== "ACCEPTED" && h.outcome !== "DISCARDED").length;
}

/**
 * Collapsible log of earlier generation attempts for one question, so the
 * admin sees why it failed before regenerating it again.
 */
export function AttemptHistory({ history }: { history: AttemptLogEntry[] }) {
  if (history.length === 0) return null;
  const tries = countTries(history);
  const last = history[0];
  return (
    <details className="mt-1 text-xs">
      <summary className="cursor-pointer select-none text-muted-foreground hover:text-foreground">
        <span className="rounded bg-orange-100 px-1.5 py-0.5 font-medium text-orange-800 dark:bg-orange-900/30 dark:text-orange-300">
          נוסה {tries}×
        </span>{" "}
        אחרון: <span className={OUTCOME_CLASS[last.outcome]}>{OUTCOME_LABEL[last.outcome]}</span>
        {last.reasons.length > 0 && <> — {last.reasons.join(" · ")}</>}
      </summary>
      <ol className="mt-1 space-y-1 border-r-2 border-muted pr-2">
        {history.map((h) => (
          <li key={h.id}>
            <span className="font-mono text-muted-foreground" dir="ltr">
              {dateFmt.format(new Date(h.createdAt))}
            </span>{" "}
            <span className="text-muted-foreground">{h.kind === "REGENERATE" ? "חילול מחדש" : "ראשוני"}</span>{" "}
            <span className={`font-medium ${OUTCOME_CLASS[h.outcome]}`}>{OUTCOME_LABEL[h.outcome]}</span>
            {h.reasons.length > 0 && <span> — {h.reasons.join(" · ")}</span>}
            {h.hint && (
              <span className="block text-muted-foreground" title={h.hint}>
                רמז: {h.hint.length > 80 ? h.hint.slice(0, 80) + "…" : h.hint}
              </span>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}
