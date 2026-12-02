"use server";
import { z } from "zod";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { getContentLocale, getLocale } from "@/lib/locale";
import { hasUsableAnswerWhere, questionAccessWhere } from "@/lib/plan";
import { getSavedQuestionIds, getWrongQuestionIds } from "@/lib/my-questions";
import { reviewQuizBaseName, withDate } from "@/lib/quiz-names";
import { recordStandaloneAttempt } from "@/lib/standalone-attempt";
import { getSpacedReview } from "@/lib/spaced-review";

const ReviewQuizSchema = z.object({
  source: z.enum(["wrong", "saved", "due"]),
  name: z.string().max(200).optional(),
  questionLimit: z.coerce.number().int().min(1).optional(),
});

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Build a quiz from the user's own question lists: questions whose latest
 * answer was wrong, saved (bookmarked / highlighted) questions, or mistakes
 * due for spaced review today (see lib/spaced-review). The quiz is
 * a fixed, shuffled set, so already-answered questions are served again.
 */
export async function createReviewQuizAction(formData: FormData) {
  const me = await requireUser();
  const raw = formData.get("questionLimit");
  const data = ReviewQuizSchema.parse({
    source: formData.get("reviewSource"),
    name: (formData.get("name") as string | null) || undefined,
    questionLimit: raw && String(raw).trim() !== "" ? raw : undefined,
  });
  const [locale, contentLocale] = await Promise.all([getLocale(), getContentLocale()]);

  const candidateIds =
    data.source === "wrong"
      ? await getWrongQuestionIds(me)
      : data.source === "due"
        ? (await getSpacedReview(me)).dueIds
        : await getSavedQuestionIds(me, contentLocale);

  // Keep only questions that can actually be served (usable answer, plan gate).
  const planGate = await questionAccessWhere(me);
  const usable = candidateIds.length
    ? await db.question.findMany({
        where: { id: { in: candidateIds }, AND: [planGate, hasUsableAnswerWhere] },
        select: { id: true, chapterIds: true },
      })
    : [];

  if (usable.length === 0) {
    redirect(`/study/new?mode=review&source=${data.source}&empty=1`);
  }

  // Spaced review takes the most overdue first (candidateIds is ordered that
  // way) and shuffles within the session; the other lists are random samples.
  const limit = data.questionLimit ?? usable.length;
  const rank = new Map(candidateIds.map((id, i) => [id, i]));
  const picked =
    data.source === "due"
      ? shuffle([...usable].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!).slice(0, limit))
      : shuffle(usable).slice(0, limit);
  const chapterIds = [...new Set(picked.flatMap((q) => q.chapterIds))];

  const baseName = data.name?.trim() || withDate(reviewQuizBaseName(data.source, locale));
  const existing = await db.quiz.findMany({ where: { userId: me.id }, select: { name: true } });
  const names = new Set(existing.map((q) => q.name));
  let name = baseName;
  for (let i = 2; names.has(name); i++) name = `${baseName} (${i})`;

  const quiz = await db.quiz.create({
    data: { userId: me.id, name, chapterIds, questionIds: picked.map((q) => q.id) },
  });
  redirect(`/quiz/${quiz.id}`);
}

/**
 * One-tap "redo my mistakes" from a finished quiz: a new quiz made of the
 * questions whose latest answer in that quiz was wrong.
 */
export async function createRedoMistakesQuizAction(formData: FormData) {
  const me = await requireUser();
  const quizId = Number(formData.get("quizId"));
  if (!Number.isInteger(quizId)) redirect("/quizzes");
  const quiz = await db.quiz.findFirst({ where: { id: quizId, userId: me.id }, select: { name: true } });
  if (!quiz) redirect("/quizzes");

  const attempts = await db.attempt.findMany({
    where: { userId: me.id, quizId },
    orderBy: { createdAt: "desc" },
    select: { questionId: true, isCorrect: true },
  });
  const latest = new Map<number, boolean>();
  for (const a of attempts) if (!latest.has(a.questionId)) latest.set(a.questionId, a.isCorrect);
  const wrongIds = [...latest].filter(([, ok]) => !ok).map(([id]) => id);

  const planGate = await questionAccessWhere(me);
  const usable = wrongIds.length
    ? await db.question.findMany({
        where: { id: { in: wrongIds }, AND: [planGate, hasUsableAnswerWhere] },
        select: { id: true, chapterIds: true },
      })
    : [];
  if (usable.length === 0) redirect(`/quiz/${quizId}/review`);

  const picked = shuffle(usable);
  const locale = await getLocale();
  const baseName = `${reviewQuizBaseName("wrong", locale)}: ${quiz.name}`.slice(0, 180);
  const existing = await db.quiz.findMany({ where: { userId: me.id }, select: { name: true } });
  const names = new Set(existing.map((q) => q.name));
  let name = baseName;
  for (let i = 2; names.has(name); i++) name = `${baseName} (${i})`;

  const created = await db.quiz.create({
    data: {
      userId: me.id,
      name,
      chapterIds: [...new Set(picked.flatMap((q) => q.chapterIds))],
      questionIds: picked.map((q) => q.id),
    },
  });
  redirect(`/quiz/${created.id}`);
}

/**
 * Record an answer given outside a quiz (re-testing on the question page or
 * the Saved tab). It counts as the latest attempt, so answering a mistake
 * correctly moves it off the "Got wrong" list.
 */
export async function recordStandaloneAttemptAction(input: {
  questionId: number;
  chosen: "A" | "B" | "C" | "D";
}): Promise<{ isCorrect: boolean }> {
  const me = await requireUser();
  return recordStandaloneAttempt(me, input);
}
