import type { Prisma } from "@prisma/client";

// Single source of truth for "can a learner see this question?". Used by the
// learner gate (lib/plan.ts), the admin counts (/admin/questions,
// /admin/demo-plan) and the per-question status shown to admins, so all three
// always agree.
//
// Gates, in order:
//  1. disabled            — admin switched it off by hand.
//  2. auto-disabled       — computed, never stored: no generated answer, the
//                           stem points at a figure that was never attached, or
//                           the answer is flagged insufficientEvidence ("הראיות
//                           בספר הלימוד אינן מספיקות"; manual approval and
//                           notInEdition exempt). Clears itself once a good
//                           answer is generated / the image is uploaded /
//                           "אין צורך בתמונה" is clicked.
//  3. publish threshold   — answer confidence below the סף (unless approved).
//  4. auto-hide           — low success rate (unless approved).
// A notInEdition question skips 3 and 4: its topic is not in Miller 10, so it
// is shown with every option accepted as correct and a notice in the stem.

type Choice = "A" | "B" | "C" | "D";
export const ALL_CHOICES: Choice[] = ["A", "B", "C", "D"];

/** Refers to a figure that was never attached (and not dismissed by an admin). */
export const MISSING_IMAGE_WHERE = {
  missingImage: true,
  imageUrl: null,
  imageNotNeeded: false,
} satisfies Prisma.QuestionWhereInput;

/**
 * The answer itself says the book doesn't prove it. notInEdition questions are
 * always insufficientEvidence (that is how they get flagged) and are handled by
 * accepting every option instead; an admin approval also overrides.
 */
export const INSUFFICIENT_EVIDENCE_WHERE = {
  adminApproved: false,
  notInEdition: false,
  geminiAnswer: { is: { insufficientEvidence: true } },
} satisfies Prisma.QuestionWhereInput;

/** Questions hidden automatically: no generated answer, missing figure, or insufficient evidence. */
export const AUTO_DISABLED_WHERE: Prisma.QuestionWhereInput = {
  OR: [{ geminiAnswer: { is: null } }, MISSING_IMAGE_WHERE, INSUFFICIENT_EVIDENCE_WHERE],
};

/** Complement of AUTO_DISABLED_WHERE. */
export const NOT_AUTO_DISABLED_WHERE: Prisma.QuestionWhereInput = {
  geminiAnswer: { isNot: null },
  NOT: [MISSING_IMAGE_WHERE, INSUFFICIENT_EVIDENCE_WHERE],
};

/** Prisma `where` for questions a learner (any plan) can see, before the demo source gate. */
export function learnerVisibleWhere(threshold: number, hiddenIds: number[]): Prisma.QuestionWhereInput {
  const and: Prisma.QuestionWhereInput[] = [
    NOT_AUTO_DISABLED_WHERE,
    {
      OR: [
        { adminApproved: true },
        { notInEdition: true },
        { geminiAnswer: { is: { confidence: { gte: threshold } } } },
      ],
    },
  ];
  if (hiddenIds.length > 0) {
    and.push({ OR: [{ adminApproved: true }, { notInEdition: true }, { id: { notIn: hiddenIds } }] });
  }
  return { disabled: false, AND: and };
}

export type AutoDisableReason = "noAnswer" | "missingImage" | "insufficientEvidence";

export const AUTO_DISABLE_LABEL: Record<AutoDisableReason, string> = {
  noAnswer: "ללא הסבר שחולל",
  missingImage: "מפנה לאיור שלא צורף",
  insufficientEvidence: "ראיות לא מספיקות בספר",
};

export function autoDisableReasons(q: {
  hasAnswer: boolean;
  insufficientEvidence: boolean;
  adminApproved: boolean;
  notInEdition: boolean;
  missingImage: boolean;
  imageUrl: string | null;
  imageNotNeeded: boolean;
}): AutoDisableReason[] {
  const reasons: AutoDisableReason[] = [];
  if (!q.hasAnswer) reasons.push("noAnswer");
  if (q.missingImage && !q.imageUrl && !q.imageNotNeeded) reasons.push("missingImage");
  if (q.hasAnswer && q.insufficientEvidence && !q.adminApproved && !q.notInEdition) {
    reasons.push("insufficientEvidence");
  }
  return reasons;
}

export type Visibility = {
  visible: boolean;
  disabled: boolean;
  autoDisabled: AutoDisableReason[];
  belowThreshold: boolean;
  autoHidden: boolean;
  notInEdition: boolean;
};

/** Per-question version of learnerVisibleWhere, for admin displays. */
export function questionVisibility(
  q: {
    disabled: boolean;
    adminApproved: boolean;
    notInEdition: boolean;
    missingImage: boolean;
    imageUrl: string | null;
    imageNotNeeded: boolean;
    confidence: number | null;
    hasAnswer: boolean;
    insufficientEvidence: boolean;
  },
  ctx: { threshold: number; autoHidden: boolean },
): Visibility {
  const autoDisabled = autoDisableReasons(q);
  const exempt = q.adminApproved || q.notInEdition;
  const belowThreshold = !exempt && (q.confidence === null || q.confidence < ctx.threshold);
  const autoHidden = !exempt && ctx.autoHidden;
  return {
    visible: !q.disabled && autoDisabled.length === 0 && !belowThreshold && !autoHidden,
    disabled: q.disabled,
    autoDisabled,
    belowThreshold,
    autoHidden,
    notInEdition: q.notInEdition,
  };
}

/** Answers accepted besides the primary. A notInEdition question accepts every option. */
export function effectiveAcceptedAnswers(q: { acceptedAnswers: Choice[] | string[]; notInEdition?: boolean | null }): Choice[] {
  return q.notInEdition ? [...ALL_CHOICES] : (q.acceptedAnswers as Choice[]);
}

export const NOT_IN_EDITION_NOTICE =
  "שאלה זו אינה מופיעה במהדורה הנוכחית של Miller (מהדורה 10) — כל התשובות נחשבות נכונות.";
