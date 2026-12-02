import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { hasUsableAnswerWhere, questionAccessWhere, type PlanGatedUser } from "@/lib/plan";

/**
 * Spaced repetition for mistakes, derived entirely from Attempt history (no
 * extra state). A wrong answer puts a question in step 0, due the next day.
 * Each correct answer given on or after its due day moves it up a step; after
 * the last step it's considered learned. Any wrong answer starts it over.
 * Correct answers before the due day (e.g. redoing a quiz the same day) don't
 * move it, since recall right after seeing the answer proves little.
 */
export const REVIEW_INTERVAL_DAYS = [1, 3, 7] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const ISRAEL_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jerusalem",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Israel calendar day as a day number, so "due tomorrow" flips at local midnight. */
export function israelDayNumber(d: Date): number {
  const [y, m, day] = ISRAEL_DAY.format(d).split("-").map(Number);
  return Date.UTC(y, m - 1, day) / DAY_MS;
}

export type ReviewStep = { step: number; dueDay: number };

/** Where one question stands, given its attempts oldest-first; null when not in review. */
export function scheduleFromAttempts(attempts: { isCorrect: boolean; createdAt: Date }[]): ReviewStep | null {
  let step = -1;
  let dueDay = 0;
  for (const a of attempts) {
    const day = israelDayNumber(a.createdAt);
    if (!a.isCorrect) {
      step = 0;
      dueDay = day + REVIEW_INTERVAL_DAYS[0];
    } else if (step >= 0 && day >= dueDay) {
      step++;
      if (step >= REVIEW_INTERVAL_DAYS.length) step = -1;
      else dueDay = day + REVIEW_INTERVAL_DAYS[step];
    }
  }
  return step >= 0 ? { step, dueDay } : null;
}

export interface SpacedReviewSummary {
  /** Due today or earlier, most overdue first. */
  dueIds: number[];
  /** Becoming due tomorrow. */
  dueTomorrow: number;
  /** Every question still in the cycle (due or not). */
  inReview: number;
}

/** The user's spaced-review queue, limited to questions they can currently be served. */
export async function getSpacedReview(user: PlanGatedUser, now: Date = new Date()): Promise<SpacedReviewSummary> {
  const planGate = (await questionAccessWhere(user)) as Prisma.QuestionWhereInput;
  const rows = await db.attempt.findMany({
    where: { userId: user.id, question: { AND: [planGate, hasUsableAnswerWhere] } },
    select: { questionId: true, isCorrect: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  const byQuestion = new Map<number, { isCorrect: boolean; createdAt: Date }[]>();
  for (const r of rows) {
    const list = byQuestion.get(r.questionId);
    if (list) list.push(r);
    else byQuestion.set(r.questionId, [r]);
  }

  const today = israelDayNumber(now);
  const due: { id: number; dueDay: number }[] = [];
  let dueTomorrow = 0;
  let inReview = 0;
  for (const [id, list] of byQuestion) {
    const s = scheduleFromAttempts(list);
    if (!s) continue;
    inReview++;
    if (s.dueDay <= today) due.push({ id, dueDay: s.dueDay });
    else if (s.dueDay === today + 1) dueTomorrow++;
  }
  due.sort((a, b) => a.dueDay - b.dueDay);
  return { dueIds: due.map((d) => d.id), dueTomorrow, inReview };
}
