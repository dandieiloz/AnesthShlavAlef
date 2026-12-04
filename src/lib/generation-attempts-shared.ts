import type { Choice, JobKind } from "@prisma/client";

/** Pure helpers/types for GenerationAttempt, safe to import from client code and scripts. */

export type AttemptOutcome =
  | "FAILED" // the run threw (rate limit, no chunks, …)
  | "LOW_QUALITY" // went live but weak (low confidence / escalated / no evidence)
  | "STAGED" // staged as a candidate for review in /admin/candidates
  | "PUBLISHED" // went live and passed the quality bar
  | "ACCEPTED" // admin accepted a staged candidate
  | "DISCARDED" // admin discarded a staged candidate
  | "LEGACY"; // backfilled run from before logging; its result was not kept

export type AttemptLogEntry = {
  id: number;
  createdAt: string;
  kind: JobKind;
  outcome: AttemptOutcome;
  reasons: string[];
  confidence: number | null;
  hint: string | null;
};

export type QualityFields = {
  confidence: number | null;
  escalated: boolean;
  insufficientEvidence: boolean;
  correctAnswer: Choice;
};

export type QuestionFlags = {
  correctAnswer: Choice | null;
  acceptedAnswers: Choice[];
  notInEdition: boolean;
  missingImage: boolean;
};

export function isWeak(a: QualityFields, threshold: number): boolean {
  return a.escalated || a.insufficientEvidence || (a.confidence !== null && a.confidence < threshold);
}

/** Hebrew reasons a generated answer counts as weak or was held back. */
export function qualityReasons(a: QualityFields, threshold: number, q: QuestionFlags): string[] {
  const reasons: string[] = [];
  if (q.correctAnswer && a.correctAnswer !== q.correctAnswer && !q.acceptedAnswers.includes(a.correctAnswer)) {
    reasons.push(`ענה ${a.correctAnswer}, המפתח ${[q.correctAnswer, ...q.acceptedAnswers].join("/")}`);
  }
  if (a.confidence !== null && a.confidence < threshold) {
    reasons.push(`ביטחון ${Math.round(a.confidence * 100)}%`);
  }
  if (a.insufficientEvidence) reasons.push("ראיות חסרות");
  if (q.notInEdition) reasons.push("הנושא לא נמצא במהדורה הנוכחית");
  if (q.missingImage) reasons.push("איור חסר — נענה בלי לראות אותו");
  if (a.escalated && reasons.length === 0) reasons.push("הועבר ל-Pro (Escalated)");
  return reasons;
}

/** Shorten provider errors (e.g. a 429 JSON blob) to something readable. */
export function summarizeError(msg: string): string {
  if (/\b429\b|rate.?limit|RESOURCE_EXHAUSTED|spending cap/i.test(msg)) return "מגבלת קצב/תקציב של Gemini (429)";
  if (/No chunks retrieved/i.test(msg)) return "לא נמצאו קטעים מהספר (אין פרקים טעונים)";
  if (/timeout|timed out|ETIMEDOUT|deadline/i.test(msg)) return "תם הזמן (timeout)";
  if (/העיבוד נקטע/.test(msg)) return "העיבוד נקטע (השרת הופסק באמצע)";
  return msg.length > 200 ? msg.slice(0, 200) + "…" : msg;
}
