"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { disableNotInEditionAction, dismissNotInEditionAction } from "./actions";

export type NotInEditionQuestion = {
  id: number;
  stem: string;
  source: string | null;
  chapterNumber: number;
  note: string | null;
  flaggedAt: string | null;
};

/**
 * Questions whose topic answer generation could not find anywhere in the
 * current Miller edition, even after widened retrieval: likely written for an
 * older edition. Admin disables them (hidden from learners) or dismisses.
 */
export function NotInEditionPanel({ questions: initial }: { questions: NotInEditionQuestion[] }) {
  const router = useRouter();
  const [questions, setQuestions] = useState(initial);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [pending, startTransition] = useTransition();

  if (questions.length === 0) return null;

  const selectedIds = questions.filter((q) => selected.has(q.id)).map((q) => q.id);
  const allSelected = selectedIds.length === questions.length;

  const toggle = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const run = (ids: number[], action: (ids: number[]) => Promise<number>) =>
    startTransition(async () => {
      await action(ids);
      const done = new Set(ids);
      setQuestions((prev) => prev.filter((q) => !done.has(q.id)));
      setSelected((prev) => new Set([...prev].filter((id) => !done.has(id))));
      router.refresh();
    });

  return (
    <div className="rounded border border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/30 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-violet-800 dark:text-violet-300">
          {questions.length} שאלות שנושאן לא נמצא במהדורה הנוכחית של Miller
        </p>
        {selectedIds.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <button
              disabled={pending}
              onClick={() => run(selectedIds, disableNotInEditionAction)}
              className="rounded bg-violet-600 px-3 py-1.5 text-sm text-white hover:bg-violet-700 disabled:opacity-50"
            >
              השבת נבחרות ({selectedIds.length})
            </button>
            <button
              disabled={pending}
              onClick={() => run(selectedIds, dismissNotInEditionAction)}
              className="rounded border border-violet-600 px-3 py-1.5 text-sm text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-900/30 disabled:opacity-50"
            >
              בטל סימון ({selectedIds.length})
            </button>
          </div>
        )}
      </div>
      <p className="text-xs text-violet-700/80 dark:text-violet-300/80">
        גם לאחר חיפוש מורחב לא נמצא בספר כל קטע שעוסק בנושא השאלה — ייתכן שנכתבה למהדורה קודמת והנושא הוסר או שונה.
        השבתה מסתירה את השאלה מהלומדים; ביטול הסימון משאיר אותה פעילה.
      </p>
      <div className="rounded border overflow-x-auto bg-white dark:bg-background max-h-[32rem] overflow-y-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="w-10 px-3 py-2">
                <input
                  type="checkbox"
                  aria-label="בחר הכל"
                  checked={allSelected}
                  onChange={() => setSelected(allSelected ? new Set() : new Set(questions.map((q) => q.id)))}
                />
              </th>
              <th className="px-3 py-2 text-right font-medium">שאלה</th>
              <th className="w-20 px-3 py-2 text-center font-medium">פרק</th>
              <th className="w-44 px-3 py-2 text-center font-medium">פעולה</th>
            </tr>
          </thead>
          <tbody>
            {questions.map((q) => (
              <tr
                key={q.id}
                className={`border-b last:border-0 align-top ${selected.has(q.id) ? "bg-primary/5" : "hover:bg-muted/30"}`}
              >
                <td className="px-3 py-2 text-center">
                  <input type="checkbox" checked={selected.has(q.id)} onChange={() => toggle(q.id)} />
                </td>
                <td className="px-3 py-2 max-w-md">
                  <Link
                    href={`/history/${q.id}`}
                    className="text-primary hover:underline font-medium line-clamp-2"
                    title={q.stem}
                  >
                    {q.stem.length > 90 ? q.stem.slice(0, 90) + "…" : q.stem}
                  </Link>
                  {q.source && <p className="text-xs text-muted-foreground mt-0.5">{q.source}</p>}
                  {q.note && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-violet-700 dark:text-violet-300">
                        מה חסר לפי המודל
                      </summary>
                      <p className="mt-1 whitespace-pre-line text-xs text-muted-foreground">{q.note}</p>
                    </details>
                  )}
                </td>
                <td className="px-3 py-2 text-center text-xs text-muted-foreground">{q.chapterNumber}</td>
                <td className="px-3 py-2 text-center">
                  <div className="flex flex-wrap justify-center gap-1">
                    <button
                      disabled={pending}
                      onClick={() => run([q.id], disableNotInEditionAction)}
                      className="rounded bg-violet-600 px-2 py-1 text-xs text-white hover:bg-violet-700 disabled:opacity-50"
                    >
                      השבת
                    </button>
                    <button
                      disabled={pending}
                      onClick={() => run([q.id], dismissNotInEditionAction)}
                      className="rounded border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                    >
                      בטל סימון
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
