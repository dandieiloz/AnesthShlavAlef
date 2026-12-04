"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { disableMissingImageAction, markImageNotNeededAction } from "./actions";

export type MissingImageQuestion = {
  id: number;
  stem: string;
  source: string | null;
  chapterNumber: number;
  disabled: boolean;
};

/**
 * Questions whose stem refers to a figure ("בתרשים", "עקומה C", "התמונה
 * המצורפת") but that have no image: likely imported without it. The admin
 * finds the image in the source exam and uploads it on the question page
 * (which clears the flag), marks "no image needed", or disables the question.
 */
export function MissingImagePanel({ questions: initial }: { questions: MissingImageQuestion[] }) {
  const router = useRouter();
  const [questions, setQuestions] = useState(initial);
  const [pending, startTransition] = useTransition();

  if (questions.length === 0) return null;

  const run = (ids: number[], action: (ids: number[]) => Promise<number>, removeFromList: boolean) =>
    startTransition(async () => {
      await action(ids);
      const done = new Set(ids);
      setQuestions((prev) =>
        removeFromList
          ? prev.filter((q) => !done.has(q.id))
          : prev.map((q) => (done.has(q.id) ? { ...q, disabled: true } : q)),
      );
      router.refresh();
    });

  const activeCount = questions.filter((q) => !q.disabled).length;

  return (
    <div className="rounded border border-cyan-300 dark:border-cyan-700 bg-cyan-50 dark:bg-cyan-950/30 p-4 space-y-3">
      <p className="text-sm font-medium text-cyan-800 dark:text-cyan-300">
        {questions.length} שאלות שמפנות לאיור שלא צורף
        {activeCount < questions.length && ` (${activeCount} פעילות)`}
      </p>
      <p className="text-xs text-cyan-700/80 dark:text-cyan-300/80">
        נוסח השאלה מפנה לתרשים/גרף/תמונה, אך לשאלה אין תמונה — כנראה יובאה בלעדיה. מצאו את האיור במבחן המקור והעלו
        אותו בעמוד השאלה (הסימון יוסר והתשובה תחולל מחדש), או סמנו שאין צורך בתמונה.
      </p>
      <div className="rounded border overflow-x-auto bg-white dark:bg-background max-h-[32rem] overflow-y-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-3 py-2 text-right font-medium">שאלה</th>
              <th className="w-20 px-3 py-2 text-center font-medium">פרק</th>
              <th className="w-64 px-3 py-2 text-center font-medium">פעולה</th>
            </tr>
          </thead>
          <tbody>
            {questions.map((q) => (
              <tr key={q.id} className={`border-b last:border-0 hover:bg-muted/30 ${q.disabled ? "opacity-60" : ""}`}>
                <td className="px-3 py-2 max-w-md">
                  <Link
                    href={`/history/${q.id}`}
                    className="text-primary hover:underline font-medium line-clamp-2"
                    title={q.stem}
                  >
                    {q.stem.length > 90 ? q.stem.slice(0, 90) + "…" : q.stem}
                  </Link>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {q.source ?? "ללא מקור"}
                    {q.disabled && (
                      <span className="ms-2 rounded bg-amber-100 dark:bg-amber-900/40 px-1.5 py-0.5 text-amber-800 dark:text-amber-200">
                        מושבתת
                      </span>
                    )}
                  </p>
                </td>
                <td className="px-3 py-2 text-center text-xs text-muted-foreground">{q.chapterNumber}</td>
                <td className="px-3 py-2 text-center">
                  <div className="flex flex-wrap justify-center gap-1">
                    <Link
                      href={`/history/${q.id}`}
                      className="rounded bg-cyan-600 px-2 py-1 text-xs text-white hover:bg-cyan-700"
                    >
                      העלה תמונה
                    </Link>
                    <button
                      disabled={pending}
                      onClick={() => run([q.id], markImageNotNeededAction, true)}
                      className="rounded border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                    >
                      אין צורך בתמונה
                    </button>
                    {!q.disabled && (
                      <button
                        disabled={pending}
                        onClick={() => run([q.id], disableMissingImageAction, false)}
                        className="rounded border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                      >
                        השבת
                      </button>
                    )}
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
