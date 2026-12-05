import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import Link from "next/link";
import { type EvidenceCitationDisplay } from "@/components/AnswerExplanation";
import {
  saveQuestionAction,
  updateQuestionChaptersAction,
  resetChapterAutoTagAction,
  addAdminNoteAction,
  deleteAdminNoteAction,
  setAlgorithmVersionAction,
} from "@/app/admin/actions";
import {
  enqueueInitialJobAction,
  enqueueRegenerationAction,
  dismissNotInEditionAction,
  markImageNotNeededAction,
} from "@/app/admin/queue/actions";
import {
  resolveReportAction,
  reopenReportAction,
  updateAnswerReportResponseAction,
} from "@/app/admin/reports/actions";
import { deleteCommentAction, postCommentAction } from "@/app/(user)/actions";
import { DeleteQuestionButton } from "./DeleteQuestionButton";
import { DisableQuestionButton } from "./DisableQuestionButton";
import { ApproveQuestionButton } from "./ApproveQuestionButton";
import { EditableGeminiAnswer } from "./EditableGeminiAnswer";
import { QUESTION_SOURCES } from "@/lib/hospitals";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { GroupCombobox } from "@/components/GroupCombobox";
import { QuestionImage } from "@/components/QuestionImage";
import { QuestionVideo } from "@/components/QuestionVideo";
import { updateQuestionImageAction, updateQuestionVideoAction } from "@/app/admin/new-question/actions";
import { getPublishConfidenceThreshold } from "@/lib/publish-threshold";
import { getAutoHiddenQuestionIds } from "@/lib/auto-hide-threshold";
import { questionVisibility, AUTO_DISABLE_LABEL } from "@/lib/question-availability";

export async function AdminQuestionPanel({
  questionId,
  error,
}: {
  questionId: number;
  error?: string;
}) {
  await requireAdmin();
  const q = await db.question.findUnique({
    where: { id: questionId },
    include: { chapter: true, geminiAnswer: true },
  });
  if (!q) return null;

  // Check for an open generation job
  const openJob = await db.answerGenerationJob.findFirst({
    where: { questionId: q.id, status: { in: ["PENDING", "PROCESSING"] } },
    select: { id: true, status: true, kind: true },
  });

  // Pending regeneration candidate awaiting admin review
  const pendingCandidate = await db.geminiAnswerCandidate.findUnique({
    where: { questionId: q.id },
    select: { generatedAt: true, correctAnswer: true, confidence: true },
  });

  // Load metadata for chapters this question is tagged with (so we can display titles)
  const taggedChapters = await db.chapter.findMany({
    where: { id: { in: q.chapterIds.length > 0 ? q.chapterIds : [q.chapterId] } },
    select: { id: true, number: true, title: true },
    orderBy: { number: "asc" },
  });
  const allChapters = await db.chapter.findMany({
    select: { number: true, title: true },
    orderBy: { number: "asc" },
  });

  const adminNotes = await db.questionAdminNote.findMany({
    where: { questionId: q.id },
    include: { author: { select: { name: true, email: true } } },
    orderBy: { createdAt: "desc" },
  });

  const comments = await db.forumReply.findMany({
    where: { thread: { questionId: q.id } },
    include: { author: { select: { name: true, email: true, hospitalName: true } } },
    orderBy: { createdAt: "desc" },
  });

  // User-submitted reports (דיווחים) on this question's answer
  const reports = await db.answerReport.findMany({
    where: { questionId: q.id },
    include: {
      user: { select: { name: true, email: true } },
      resolver: { select: { name: true, email: true } },
    },
    orderBy: { id: "desc" },
  });
  const openReportsCount = reports.filter((r) => r.status === "OPEN").length;

  // Per-question attempt stats
  const [attemptTotal, attemptCorrect, uniqueUsersGroup] = await Promise.all([
    db.attempt.count({ where: { questionId: q.id } }),
    db.attempt.count({ where: { questionId: q.id, isCorrect: true } }),
    db.attempt.groupBy({ by: ["userId"], where: { questionId: q.id } }),
  ]);
  const uniqueUsers = uniqueUsersGroup.length;
  const percentCorrect =
    attemptTotal === 0 ? null : Math.round((attemptCorrect / attemptTotal) * 100);

  const publishThreshold = await getPublishConfidenceThreshold();
  const answerConfidence = q.geminiAnswer?.confidence ?? null;
  const meetsThreshold = answerConfidence !== null && answerConfidence >= publishThreshold;
  // Show the approve toggle only when manual approval matters: either the answer is
  // below threshold (and admin can publish it), or it is already manually approved (so
  // admin can revoke). If the answer already meets the threshold, the button is hidden.
  const showApproveButton =
    q.adminApproved || !meetsThreshold || (q.geminiAnswer?.insufficientEvidence ?? false);

  const autoHiddenIds = await getAutoHiddenQuestionIds();
  const vis = questionVisibility(
    {
      ...q,
      confidence: answerConfidence,
      hasAnswer: q.geminiAnswer !== null,
      insufficientEvidence: q.geminiAnswer?.insufficientEvidence ?? false,
    },
    { threshold: publishThreshold, autoHidden: autoHiddenIds.includes(q.id) },
  );
  // Every reason the question is hidden from learners, in gate order.
  const hiddenReasons: string[] = [];
  if (vis.disabled) hiddenReasons.push("הושבתה ידנית על ידי מנהל");
  for (const r of vis.autoDisabled) hiddenReasons.push(`הושבתה אוטומטית: ${AUTO_DISABLE_LABEL[r]}`);
  if (vis.belowThreshold) {
    hiddenReasons.push(
      `ביטחון ההסבר (${answerConfidence === null ? "—" : Math.round(answerConfidence * 100) + "%"}) מתחת לסף הפרסום (${Math.round(publishThreshold * 100)}%)`,
    );
  }
  if (vis.autoHidden) hiddenReasons.push("הוסתרה אוטומטית: אחוז הצלחה נמוך");

  return (
    <div className="mt-8 rounded-lg border-2 border-dashed border-amber-300 bg-amber-50/40 p-4 dark:border-amber-700 dark:bg-amber-950/10">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="rounded bg-amber-200 px-2 py-0.5 text-xs font-bold text-amber-900 dark:bg-amber-800 dark:text-amber-100">
          ניהול (מנהלים בלבד)
        </span>
        <Link href="/admin/questions" className="text-sm text-primary hover:underline">
          ← כל השאלות
        </Link>
        <Link
          href={`/admin/chapters/${q.chapter.number}/questions`}
          className="text-sm text-primary hover:underline"
        >
          ← פרק {q.chapter.number}
        </Link>
      </div>

      <div
        className={`mt-2 rounded-lg border-2 p-3 text-sm ${
          vis.visible
            ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-100"
            : "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-700 dark:bg-rose-950/30 dark:text-rose-100"
        }`}
      >
        <div className="font-bold">
          {vis.visible ? "✅ גלויה ללומדים" : "⛔ מוסתרת מהלומדים"}
        </div>
        {vis.visible ? (
          <p className="mt-0.5 text-xs">
            {q.adminApproved
              ? "מוצגת כי אושרה ידנית (עוקפת את סף הביטחון ואת ההסתרה האוטומטית)."
              : q.notInEdition
                ? "מוצגת עם הודעה שהנושא אינו ב-Miller 10, וכל התשובות נחשבות נכונות."
                : "עוברת את כל כללי הפרסום."}{" "}
            משתמשי דמו רואים אותה רק אם המקור שלה ברשימת הדמו.
          </p>
        ) : (
          <ul className="mt-1 list-disc ps-5 text-xs">
            {hiddenReasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        {q.notInEdition && !vis.visible && (
          <p className="mt-1 text-xs">כשתוצג: עם הודעה שהנושא אינו ב-Miller 10, וכל התשובות ייחשבו נכונות.</p>
        )}
      </div>

      <div className="flex items-center justify-between mt-2">
        <h2 className="text-xl font-bold">שאלה #{q.id}</h2>
        <div className="flex items-center gap-2">
          {q.disabled ? (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
              מושבתת ידנית
            </span>
          ) : null}
          {q.notInEdition ? (
            <span className="rounded bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800 dark:bg-violet-900/40 dark:text-violet-200">
              לא במהדורה הנוכחית
            </span>
          ) : null}
          {q.adminApproved ? (
            <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
              מאושרת ידנית
            </span>
          ) : null}
          {q.acceptedAnswers.length > 0 ? (
            <span className="rounded bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800 dark:bg-violet-900/40 dark:text-violet-200" title={`תשובות מתקבלות נוספות: ${q.acceptedAnswers.join(", ")}`}>
              תשובות מרובות
            </span>
          ) : null}
          {showApproveButton && (
            <ApproveQuestionButton
              questionId={q.id}
              approved={q.adminApproved}
              insufficientEvidence={q.geminiAnswer?.insufficientEvidence ?? false}
            />
          )}
          <DisableQuestionButton questionId={q.id} disabled={q.disabled} />
          <DeleteQuestionButton questionId={q.id} chapterNumber={q.chapter.number} />
        </div>
      </div>
      {q.missingImage && !q.imageUrl && !q.imageNotNeeded && (
        <div className="mt-2 rounded border border-cyan-300 dark:border-cyan-700 bg-cyan-50 dark:bg-cyan-950/30 p-3 text-sm space-y-2">
          <p className="font-medium text-cyan-800 dark:text-cyan-300">
            השאלה מפנה לאיור שלא צורף — כנראה יובאה בלעדיו. העלו את האיור מהמבחן המקורי בטופס התמונה שלמטה.
          </p>
          <form
            action={async () => {
              "use server";
              await markImageNotNeededAction([questionId]);
            }}
          >
            <button type="submit" className="rounded border px-2 py-1 text-xs hover:bg-muted">
              אין צורך בתמונה
            </button>
          </form>
        </div>
      )}
      {q.notInEdition && (
        <div className="mt-2 rounded border border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/30 p-3 text-sm space-y-2">
          <p className="font-medium text-violet-800 dark:text-violet-300">
            נושא השאלה לא נמצא במהדורה הנוכחית של Miller — ייתכן שנכתבה למהדורה קודמת.
            {q.notInEditionAt && (
              <span className="font-normal text-xs text-muted-foreground"> (סומן {q.notInEditionAt.toLocaleDateString("he-IL")})</span>
            )}
          </p>
          {q.notInEditionNote && (
            <details>
              <summary className="cursor-pointer text-xs text-violet-700 dark:text-violet-300">מה חסר לפי המודל</summary>
              <p className="mt-1 whitespace-pre-line text-xs text-muted-foreground">{q.notInEditionNote}</p>
            </details>
          )}
          <form
            action={async () => {
              "use server";
              await dismissNotInEditionAction([questionId]);
            }}
          >
            <button type="submit" className="rounded border px-2 py-1 text-xs hover:bg-muted">
              בטל סימון (הנושא כן קיים בספר)
            </button>
          </form>
        </div>
      )}
      {error && (
        <div className="mt-2 rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3 text-sm text-red-800 dark:text-red-300">
          חולל הסבר נכשל: {error === "chapter-not-ingested" ? "הפרק עוד לא נטען עם תוכן" : decodeURIComponent(error)}
        </div>
      )}

      <div className="mt-4 grid grid-cols-4 gap-3">
        <div className="rounded border bg-card p-3">
          <div className="text-2xl font-bold font-mono">{attemptTotal}</div>
          <div className="text-xs text-muted-foreground mt-1">סה״כ ניסיונות</div>
        </div>
        <div className="rounded border bg-card p-3">
          <div className="text-2xl font-bold font-mono">{uniqueUsers}</div>
          <div className="text-xs text-muted-foreground mt-1">משתמשים ייחודיים</div>
        </div>
        <div className="rounded border bg-card p-3">
          <div className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
            {attemptCorrect}
          </div>
          <div className="text-xs text-muted-foreground mt-1">תשובות נכונות</div>
        </div>
        <div className="rounded border bg-card p-3">
          <div
            className={`text-2xl font-bold font-mono ${
              percentCorrect === null
                ? ""
                : percentCorrect >= 70
                  ? "text-emerald-600 dark:text-emerald-400"
                  : percentCorrect >= 50
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-red-600 dark:text-red-400"
            }`}
          >
            {percentCorrect === null ? "—" : `${percentCorrect}%`}
          </div>
          <div className="text-xs text-muted-foreground mt-1">אחוז הצלחה</div>
        </div>
      </div>

      <form action={saveQuestionAction} className="mt-4 space-y-2 rounded border bg-card p-4">
        <input type="hidden" name="id" value={q.id} />
        <input type="hidden" name="chapterNumber" value={q.chapter.number} />
        <textarea name="stem" defaultValue={q.stem} rows={3} className="w-full rounded border p-2 bg-background text-foreground" />
        <input name="optionA" defaultValue={q.optionA} className="w-full rounded border p-2 bg-background text-foreground" />
        <input name="optionB" defaultValue={q.optionB} className="w-full rounded border p-2 bg-background text-foreground" />
        <input name="optionC" defaultValue={q.optionC} className="w-full rounded border p-2 bg-background text-foreground" />
        <input name="optionD" defaultValue={q.optionD} className="w-full rounded border p-2 bg-background text-foreground" />
        {(() => {
          const m = (q.source ?? "").match(/^(.+?)\s+(\d{4})(?:\s+(.+))?$/);
          const defInstitution = m ? m[1] : "";
          const defYear = m ? m[2] : "";
          const defGroup = m ? (m[3] ?? "") : "";
          return (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[16rem]">
                <label className="block text-xs font-medium text-muted-foreground mb-1">מוסד</label>
                <SearchableSelect
                  name="sourceInstitution"
                  defaultValue={defInstitution}
                  options={QUESTION_SOURCES}
                  clearable
                  clearLabel="— ללא מוסד —"
                  placeholder="— ללא מוסד —"
                  searchPlaceholder="חיפוש מוסד..."
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">שנה</label>
                <input
                  type="number"
                  name="sourceYear"
                  min={1990}
                  max={2030}
                  defaultValue={defYear}
                  className="w-24 rounded border p-1 text-sm bg-background text-foreground"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">קבוצה (אופציונלי)</label>
                <GroupCombobox
                  name="sourceGroup"
                  defaultValue={defGroup}
                  className="w-44"
                />
              </div>
            </div>
          );
        })()}
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium">תשובה נכונה:</label>
          <select name="correctAnswer" defaultValue={q.correctAnswer ?? q.geminiAnswer?.correctAnswer ?? ""} className="rounded border p-1 text-sm bg-background text-foreground">
            <option value="">— לא הוגדר —</option>
            <option value="A">א</option>
            <option value="B">ב</option>
            <option value="C">ג</option>
            <option value="D">ד</option>
          </select>
        </div>
        {(() => {
          const primary = q.correctAnswer ?? q.geminiAnswer?.correctAnswer ?? null;
          const accepted = new Set(q.acceptedAnswers);
          const HEB: Record<"A" | "B" | "C" | "D", string> = { A: "א", B: "ב", C: "ג", D: "ד" };
          return (
            <fieldset className="flex flex-wrap items-center gap-3 rounded border border-dashed p-2">
              <legend className="px-1 text-xs font-medium text-muted-foreground">
                תשובות נוספות שמתקבלות (לשאלות עם יותר מתשובה אחת נכונה)
              </legend>
              {(["A", "B", "C", "D"] as const).map((c) => {
                const isPrimary = primary === c;
                return (
                  <label
                    key={c}
                    className={`flex items-center gap-1.5 text-sm ${isPrimary ? "opacity-50" : ""}`}
                    title={isPrimary ? "זוהי התשובה הנכונה הראשית" : undefined}
                  >
                    <input
                      type="checkbox"
                      name="acceptedAnswers"
                      value={c}
                      defaultChecked={accepted.has(c)}
                      disabled={isPrimary}
                    />
                    <span>{HEB[c]}</span>
                  </label>
                );
              })}
            </fieldset>
          );
        })()}
        <button className="rounded bg-slate-900 px-4 py-2 text-white">שמור</button>
      </form>

      <section className="mt-4 rounded border bg-card p-4">
        <h2 className="text-base font-semibold">תמונה מצורפת</h2>
        {q.imageUrl ? (
          <div className="mt-2">
            <QuestionImage url={q.imageUrl} alt={q.imageAlt} />
          </div>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">אין תמונה מצורפת.</p>
        )}
        <form action={updateQuestionImageAction} className="mt-3 space-y-2">
          <input type="hidden" name="questionId" value={q.id} />
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">
              {q.imageUrl ? "החלף תמונה" : "העלה תמונה"}
            </label>
            <input
              type="file"
              name="image"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="block text-sm"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">PNG / JPEG / WebP / GIF · עד 5MB</p>
          </div>
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">טקסט חלופי (alt)</label>
            <input
              type="text"
              name="imageAlt"
              defaultValue={q.imageAlt ?? ""}
              className="w-full rounded border p-1.5 text-sm bg-background text-foreground"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              name="intent"
              value="save"
              className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white"
            >
              שמור
            </button>
            {q.imageUrl && (
              <button
                type="submit"
                name="intent"
                value="remove"
                className="rounded border border-destructive px-3 py-1.5 text-sm text-destructive hover:bg-destructive/10"
              >
                הסר תמונה
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="mt-4 rounded border bg-card p-4">
        <h2 className="text-base font-semibold">סרטון מצורף</h2>
        {q.videoUrl ? (
          <div className="mt-2">
            <QuestionVideo url={q.videoUrl} />
            <p className="mt-1 text-[11px] text-muted-foreground break-all" dir="ltr">{q.videoUrl}</p>
          </div>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">אין סרטון מצורף.</p>
        )}
        <form action={updateQuestionVideoAction} className="mt-3 space-y-2">
          <input type="hidden" name="questionId" value={q.id} />
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">קישור וידאו</label>
            <input
              type="url"
              name="videoUrl"
              defaultValue={q.videoUrl ?? ""}
              placeholder="https://www.youtube.com/watch?v=... או https://vimeo.com/... או קובץ .mp4"
              className="w-full rounded border p-1.5 text-sm bg-background text-foreground placeholder:text-muted-foreground"
              dir="ltr"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">YouTube, Vimeo, או קובץ mp4/webm. הסרטון יתנגן אוטומטית (מושתק).</p>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              name="intent"
              value="save"
              className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white"
            >
              שמור
            </button>
            {q.videoUrl && (
              <button
                type="submit"
                name="intent"
                value="remove"
                className="rounded border border-destructive px-3 py-1.5 text-sm text-destructive hover:bg-destructive/10"
              >
                הסר סרטון
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="mt-6">
        <h2 className="text-lg font-semibold">הסבר Gemini (מטמון)</h2>
        {q.geminiAnswer ? (
          <>
            <p className="text-xs text-muted-foreground mt-1">
              נוצר {q.geminiAnswer.generatedAt.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })} · מודל: {q.geminiAnswer.model} · תשובה: {q.geminiAnswer.correctAnswer}
              {typeof q.geminiAnswer.confidence === "number" && (
                <span> · ביטחון: {(q.geminiAnswer.confidence * 100).toFixed(0)}%</span>
              )}
              {q.geminiAnswer.escalated && (
                <span className="mr-1 rounded bg-amber-100 dark:bg-amber-900/30 px-1 text-amber-800 dark:text-amber-300"> Escalated</span>
              )}
              {q.geminiAnswer.insufficientEvidence && (
                <span className="mr-1 rounded bg-red-100 dark:bg-red-900/30 px-1 text-red-800 dark:text-red-300"> Insufficient evidence</span>
              )}
              {q.geminiAnswer.sourceChapters.length > 0 && (
                <span> · פרקים שנסרקו: {q.geminiAnswer.sourceChapters.join(", ")}</span>
              )}
              {q.geminiAnswer.generationHint && (
                <span className="mr-1 rounded bg-purple-100 dark:bg-purple-900/30 px-1 text-purple-800 dark:text-purple-300"> נוצר עם רמז</span>
              )}
            </p>
            <form
              action={setAlgorithmVersionAction}
              className="mt-2 flex flex-wrap items-center gap-2 text-xs"
            >
              <input type="hidden" name="questionId" value={q.id} />
              <span className="font-medium text-muted-foreground">גרסת אלגוריתם:</span>
              <span className="rounded bg-sky-100 px-1.5 py-0.5 font-semibold text-sky-800 dark:bg-sky-900/30 dark:text-sky-300">
                v{q.geminiAnswer.algorithmVersion}
              </span>
              <select
                name="algorithmVersion"
                defaultValue={String(q.geminiAnswer.algorithmVersion)}
                className="rounded border border-input bg-background px-1.5 py-0.5"
                aria-label="גרסת אלגוריתם"
              >
                <option value="1">גרסה 1</option>
                <option value="2">גרסה 2</option>
                <option value="3">גרסה 3</option>
              </select>
              <button
                type="submit"
                className="rounded bg-slate-900 px-2 py-0.5 text-white dark:bg-slate-700"
              >
                עדכן
              </button>
            </form>
            <div className="mt-3">
              <EditableGeminiAnswer
                questionId={q.id}
                explanation={q.geminiAnswer.explanation}
                whyOthersWrong={q.geminiAnswer.whyOthersWrong}
                evidenceCitations={(q.geminiAnswer.evidenceCitations as EvidenceCitationDisplay[] | null) ?? []}
                correctAnswer={q.geminiAnswer.correctAnswer}
                options={[
                  { key: "A", text: q.optionA },
                  { key: "B", text: q.optionB },
                  { key: "C", text: q.optionC },
                  { key: "D", text: q.optionD },
                ]}
                insufficientEvidence={q.geminiAnswer.insufficientEvidence}
                defaultChapterNumber={q.chapter.number}
                explanationImageUrl={q.geminiAnswer.explanationImageUrl}
                explanationImageAlt={q.geminiAnswer.explanationImageAlt}
              />
            </div>
            <form
              action={async (formData: FormData) => {
                "use server";
                const hint = String(formData.get("hint") ?? "");
                await enqueueRegenerationAction(q.id, hint);
              }}
              className="mt-2 space-y-2"
            >
              {!openJob && !pendingCandidate && (
                <details
                  open={!!q.geminiAnswer.generationHint}
                  className="rounded border bg-muted/30 px-3 py-2 text-sm"
                >
                  <summary className="cursor-pointer text-primary hover:underline">
                    {q.geminiAnswer.generationHint
                      ? "ערוך הערה / רמז למודל"
                      : "הוסף הערה / רמז למודל (אופציונלי)"}
                  </summary>
                  <p className="mt-2 text-xs text-muted-foreground">
                    הסבר בקצרה למה ההסבר הקיים שגוי כדי לעזור למודל לחולל תשובה טובה יותר. לדוגמה:
                    &quot;התשובה הנכונה היא B כי...&quot;, &quot;המודל התעלם מהשפעת...&quot;, &quot;המקור הנכון נמצא בפרק X&quot;.
                    הראיות עדיין חייבות להגיע מקטעי המקור.
                  </p>
                  {q.geminiAnswer.generationHint && (
                    <p className="mt-2 text-xs text-purple-700 dark:text-purple-300">
                      הרמז האחרון ששימש בחילול נטען מראש — ערוך או נקה אותו לפי הצורך.
                    </p>
                  )}
                  <textarea
                    name="hint"
                    rows={4}
                    maxLength={2000}
                    defaultValue={q.geminiAnswer.generationHint ?? ""}
                    className="mt-2 w-full rounded border p-2 text-sm bg-background text-foreground"
                    placeholder="הערה למודל (עד 2000 תווים)..."
                  />
                </details>
              )}
              <button
                disabled={!!pendingCandidate}
                className="rounded border px-3 py-1 text-sm hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {pendingCandidate
                  ? "מועמד ממתין לאישור"
                  : openJob
                  ? "✓ ממתין בתור"
                  : "חולל מחדש (+ לתור)"}
              </button>
              {openJob && (
                <Link
                  href="/admin/queue"
                  className="ml-2 inline-block rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700"
                >
                  מעבר למרכז התור →
                </Link>
              )}
            </form>
            {pendingCandidate && (
              <div className="mt-3 rounded border-2 border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950/30">
                <div className="font-semibold text-amber-900 dark:text-amber-200">
                  חילול חדש ממתין לאישור
                </div>
                <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
                  נוצר {new Date(pendingCandidate.generatedAt).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })} · תשובה
                  מוצעת: {pendingCandidate.correctAnswer}
                  {pendingCandidate.confidence !== null
                    ? ` (${Math.round(pendingCandidate.confidence * 100)}%)`
                    : ""}
                </p>
                <Link
                  href={`/admin/candidates#q-${q.id}`}
                  className="mt-2 inline-block rounded bg-amber-600 px-3 py-1 text-xs font-medium text-white hover:bg-amber-700"
                >
                  השווה ובחר
                </Link>
              </div>
            )}
          </>
        ) : (
          <form
            action={async (formData: FormData) => {
              "use server";
              const hint = String(formData.get("hint") ?? "");
              await enqueueInitialJobAction(q.id, hint);
            }}
            className="mt-2 space-y-2"
          >
            {!openJob && (
              <details className="rounded border bg-muted/30 px-3 py-2 text-sm">
                <summary className="cursor-pointer text-primary hover:underline">
                  הוסף הערה / רמז למודל (אופציונלי)
                </summary>
                <p className="mt-2 text-xs text-muted-foreground">
                  עזור למודל כבר בחילול הראשון. לדוגמה: &quot;התשובה הנכונה היא B כי...&quot;,
                  &quot;שים לב להבחנה בין X ל-Y&quot;, &quot;המקור הנכון נמצא בפרק X&quot;. הראיות עדיין
                  חייבות להגיע מקטעי המקור.
                </p>
                <textarea
                  name="hint"
                  rows={4}
                  maxLength={2000}
                  className="mt-2 w-full rounded border p-2 text-sm bg-background text-foreground"
                  placeholder="הערה למודל (עד 2000 תווים)..."
                />
              </details>
            )}
            <button className="rounded bg-blue-600 px-4 py-2 text-white">
              {openJob ? "✓ ממתין בתור לחילול" : "הוסף לתור לחילול"}
            </button>
          </form>
        )}
      </section>

      <section className="mt-8 rounded border bg-card p-4">
        <h2 className="text-base font-semibold">סיווג פרקים</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {q.chapterAutoTagged ? (
            <>
              סיווג אוטומטי מתוך הראיות שהציג המודל. יתעדכן בכל חילול הסבר חדש.
            </>
          ) : (
            <span className="text-amber-700 dark:text-amber-400">סיווג ידני — לא ישתנה בחילולים אוטומטיים.</span>
          )}
        </p>
        <div className="mt-2 flex flex-wrap gap-1">
          {taggedChapters.map((c) => (
            <span
              key={c.id}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${
                c.id === q.chapterId ? "bg-primary/10 border-primary/40 text-primary" : "bg-muted text-muted-foreground"
              }`}
              title={c.title}
            >
              {c.id === q.chapterId && <span aria-label="ראשי">★</span>}
              פרק {c.number}: {c.title}
            </span>
          ))}
        </div>

        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-primary hover:underline">עריכת סיווג ידנית</summary>
          <form action={updateQuestionChaptersAction} className="mt-3 space-y-2 text-sm">
            <input type="hidden" name="questionId" value={q.id} />
            <div>
              <label className="block text-xs font-medium">פרקים משוייכים (מופרדים בפסיקים)</label>
              <input
                type="text"
                name="chapterNumbers"
                defaultValue={taggedChapters.map((c) => c.number).join(",")}
                placeholder="למשל: 24,15,11"
                className="mt-1 w-full rounded border p-1 font-mono text-sm bg-background text-foreground"
              />
            </div>
            <div>
              <label className="block text-xs font-medium">פרק ראשי</label>
              <select
                name="primaryChapterNumber"
                defaultValue={q.chapter.number}
                className="mt-1 rounded border p-1 bg-background text-foreground"
              >
                {allChapters.map((c) => (
                  <option key={c.number} value={c.number}>
                    פרק {c.number}: {c.title}
                  </option>
                ))}
              </select>
            </div>
            <button className="rounded bg-slate-900 px-3 py-1 text-xs text-white">שמור סיווג</button>
          </form>
          {!q.chapterAutoTagged && (
            <form action={async () => { "use server"; await resetChapterAutoTagAction(q.id); }} className="mt-2">
              <button className="text-xs text-primary hover:underline">
                החזר לסיווג אוטומטי (ידרוס בחילול הבא)
              </button>
            </form>
          )}
        </details>
      </section>

      {reports.length > 0 && (
        <section className="mt-8 rounded border bg-card p-4">
          <h2 className="text-base font-semibold">
            דיווחי משתמשים ({reports.length}
            {openReportsCount > 0 ? ` · ${openReportsCount} פתוחים` : ""})
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            דיווחים ששלחו משתמשים על תשובה זו. ניתן להגיב למשתמש, לסמן כטופל, או לדחות.
          </p>
          <ul className="mt-4 space-y-4">
            {reports.map((r) => {
              const statusLabel =
                r.status === "RESOLVED" ? "טופל" : r.status === "REJECTED" ? "נדחה" : "פתוח";
              const statusClass =
                r.status === "RESOLVED"
                  ? "bg-green-100 text-green-800 dark:bg-green-950/40 dark:text-green-200"
                  : r.status === "REJECTED"
                  ? "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  : "bg-yellow-100 text-yellow-800 dark:bg-yellow-950/40 dark:text-yellow-200";
              return (
                <li key={r.id} className="rounded border bg-background/60 p-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                    <span className={`rounded px-2 py-0.5 ${statusClass}`}>{statusLabel}</span>
                    <span>
                      דווח על ידי {r.user.name ?? r.user.email} · {r.createdAt.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })}
                    </span>
                    {r.status !== "OPEN" && r.resolver && (
                      <span>· נסגר על ידי {r.resolver.name ?? r.resolver.email}</span>
                    )}
                  </div>
                  <p className="mt-2 rounded bg-yellow-50 dark:bg-yellow-950/40 dark:text-yellow-200 p-2 text-sm whitespace-pre-wrap" dir="rtl">
                    <strong>תוכן הדיווח:</strong> {r.explanation}
                  </p>

                  {r.status === "OPEN" ? (
                    <form action={resolveReportAction} className="mt-3 space-y-2">
                      <input type="hidden" name="id" value={r.id} />
                      <label className="block text-xs font-medium text-muted-foreground">
                        תגובה למשתמש (לא חובה — תוצג למשתמש שדיווח)
                      </label>
                      <textarea
                        name="response"
                        rows={3}
                        placeholder="תגובה אופציונלית למשתמש שדיווח (למשל: הסבר תוקן, או הסבר מדוע התשובה נכונה)"
                        className="w-full rounded border bg-background p-2 text-sm"
                        dir="rtl"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          name="status"
                          value="RESOLVED"
                          className="rounded bg-green-600 px-3 py-1 text-sm text-white"
                        >
                          סמן כטופל ושלח תגובה
                        </button>
                        <button
                          name="status"
                          value="REJECTED"
                          className="rounded bg-slate-500 px-3 py-1 text-sm text-white"
                        >
                          דחה
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {r.adminResponse && (
                        <div className="rounded border border-emerald-300 bg-emerald-50 p-2 text-sm dark:border-emerald-700 dark:bg-emerald-950/40">
                          <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                            תגובת הצוות {r.adminResponseAt && `(${r.adminResponseAt.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })})`}
                          </div>
                          <p className="whitespace-pre-wrap text-emerald-900 dark:text-emerald-100" dir="rtl">{r.adminResponse}</p>
                        </div>
                      )}
                      <form action={updateAnswerReportResponseAction} className="space-y-2">
                        <input type="hidden" name="id" value={r.id} />
                        <textarea
                          name="response"
                          rows={2}
                          defaultValue={r.adminResponse ?? ""}
                          placeholder="ערוך תגובה למשתמש"
                          className="w-full rounded border bg-background p-2 text-sm"
                          dir="rtl"
                        />
                        <button className="rounded border bg-card px-3 py-1 text-sm hover:bg-muted">
                          עדכן תגובה
                        </button>
                      </form>
                      <form action={reopenReportAction}>
                        <input type="hidden" name="id" value={r.id} />
                        <button className="rounded border px-3 py-1 text-sm hover:bg-muted">פתח מחדש</button>
                      </form>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="mt-8 rounded border bg-card p-4">
        <h2 className="text-base font-semibold">תגובות קהילה ({comments.length})</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          תגובות שמשתמשים פרסמו על השאלה במסך הסבר התשובה.
        </p>
        <form action={postCommentAction} className="mt-3 space-y-2">
          <input type="hidden" name="questionId" value={q.id} />
          <textarea
            name="body"
            required
            rows={3}
            maxLength={2000}
            placeholder="כתוב תגובה כמנהל..."
            className="w-full rounded border p-2 text-sm bg-background text-foreground"
            dir="rtl"
          />
          <button className="rounded bg-slate-900 px-3 py-1 text-xs text-white">פרסם תגובה</button>
        </form>
        <ul className="mt-4 space-y-2">
          {comments.length === 0 && (
            <li className="text-xs text-muted-foreground">אין תגובות.</li>
          )}
          {comments.map((c) => (
            <li key={c.id} className="rounded border bg-background/60 p-2">
              <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>
                  {c.author?.name ?? c.author?.email ?? "לא ידוע"}
                  {c.author?.hospitalName ? ` · ${c.author.hospitalName}` : ""}
                  {" · "}
                  {c.createdAt.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })}
                  {c.editedAt ? " · נערך" : ""}
                </span>
                <form action={deleteCommentAction}>
                  <input type="hidden" name="commentId" value={c.id} />
                  <button className="text-red-700 hover:underline">מחק</button>
                </form>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm" dir="rtl">{c.body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-8 rounded border bg-card p-4">
        <h2 className="text-base font-semibold">הערות מנהל (פנימי)</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          הערות אלו גלויות רק למנהלים. שימושי לתיעוד שינויים, החלטות עריכה, וכד׳.
        </p>
        <form action={addAdminNoteAction} className="mt-3 space-y-2">
          <input type="hidden" name="questionId" value={q.id} />
          <textarea
            name="body"
            required
            rows={3}
            placeholder="כתוב הערה..."
            className="w-full rounded border p-2 text-sm bg-background text-foreground"
            dir="rtl"
          />
          <button className="rounded bg-slate-900 px-3 py-1 text-xs text-white">הוסף הערה</button>
        </form>
        <ul className="mt-4 space-y-2">
          {adminNotes.length === 0 && (
            <li className="text-xs text-muted-foreground">אין הערות.</li>
          )}
          {adminNotes.map((n) => (
            <li key={n.id} className="rounded border bg-background/60 p-2">
              <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>
                  {n.author?.name ?? n.author?.email ?? "לא ידוע"} ·{" "}
                  {n.createdAt.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" })}
                </span>
                <form action={deleteAdminNoteAction}>
                  <input type="hidden" name="noteId" value={n.id} />
                  <button className="text-red-700 hover:underline">מחק</button>
                </form>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm" dir="rtl">{n.body}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
