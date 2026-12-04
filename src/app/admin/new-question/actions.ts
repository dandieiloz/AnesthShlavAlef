"use server";
import { requireAdmin } from "@/lib/auth";
import { parseQuestion, parseMultipleQuestions, type ParsedQuestion } from "@/lib/wizard";
import { db } from "@/lib/db";
import { normalizeQuestionFields } from "@/lib/question-format";
import { redirect } from "next/navigation";
import { uploadQuestionImage, deleteQuestionImage, ImageValidationError } from "@/lib/question-image";

const ALLOWED_VIDEO_HOSTS = new Set([
  "youtube.com",
  "m.youtube.com",
  "youtu.be",
  "youtube-nocookie.com",
  "vimeo.com",
  "player.vimeo.com",
]);

function validateVideoUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("כתובת וידאו לא חוקית");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    throw new Error("כתובת וידאו חייבת להתחיל ב-http(s)");
  }
  const host = u.hostname.replace(/^www\./, "");
  const isDirect = /\.(mp4|webm|ogg|mov|m4v)(\?|$)/i.test(u.pathname);
  if (!ALLOWED_VIDEO_HOSTS.has(host) && !isDirect) {
    throw new Error("רק קישורי YouTube, Vimeo או קובצי וידאו (mp4/webm) נתמכים");
  }
  return u.toString();
}

export type WizardParseResult =
  | { ok: true; parsed: ParsedQuestion }
  | { ok: false; error: string };

export type WizardMultiParseResult =
  | { ok: true; parsed: ParsedQuestion[] }
  | { ok: false; error: string };

export type QueueItem = ParsedQuestion & {
  correctAnswer: "A" | "B" | "C" | "D" | null;
  source: string | null;
};

export type SaveMultipleResult = {
  saved: Array<{ id: number; stem: string }>;
  skipped: Array<{ stem: string; existingId: number }>;
  errors: string[];
};

/** Strip whitespace and common punctuation for loose equality comparison. */
function normalize(s: string): string {
  return s.toLowerCase().replace(/[\s.,\-/'“”‘’?!:;()[\]{}<>|\\@#$%^&*+=~–—]/g, "");
}

export async function saveMultipleQuestionsAction(items: QueueItem[]): Promise<SaveMultipleResult> {
  const me = await requireAdmin();
  const saved: Array<{ id: number; stem: string }> = [];
  const skipped: Array<{ stem: string; existingId: number }> = [];
  const errors: string[] = [];

  // Fetch all existing stems once — used for duplicate detection across the whole batch
  const existingQuestions = await db.question.findMany({ select: { id: true, stem: true } });
  const existingNormed = existingQuestions.map((q) => ({ id: q.id, stem: q.stem, norm: normalize(q.stem) }));

  // Fetch a placeholder chapter (RAG will overwrite chapterId/chapterIds from evidence)
  const defaultChapter = await db.chapter.findFirst({ orderBy: { number: "asc" } });
  if (!defaultChapter) throw new Error("No chapters in DB — run db:seed first");

  for (const item of items) {
    try {
      const { stem, optionA, optionB, optionC, optionD } = normalizeQuestionFields(item);
      const { correctAnswer, source } = item;
      if (!stem || !optionA || !optionB || !optionC || !optionD) {
        errors.push(`שאלה "${stem.slice(0, 40)}" — חסרים שדות`);
        continue;
      }

      const normNew = normalize(stem);
      const dup = existingNormed.find((q) => q.norm === normNew);
      if (dup) {
        skipped.push({ stem, existingId: dup.id });
        continue;
      }

      const created = await db.question.create({
        data: {
          chapterId: defaultChapter.id,
          chapterIds: [defaultChapter.id], // placeholder; RAG will overwrite from evidence
          stem,
          optionA,
          optionB,
          optionC,
          optionD,
          correctAnswer,
          source: source ?? null,
          createdById: me.id,
        },
      });
      // Enqueue a generation job — admin runs them from the Queue Center.
      await db.answerGenerationJob.create({
        data: { questionId: created.id, kind: "INITIAL", createdById: me.id },
      });
      saved.push({ id: created.id, stem });
      // Add to in-memory list so later items in the same batch are also checked
      existingNormed.push({ id: created.id, stem, norm: normalize(stem) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`שגיאה: ${msg}`);
    }
  }

  return { saved, skipped, errors };
}

export type DuplicateCheckResult =
  | { duplicate: false }
  | { duplicate: true; existingId: number; existingStem: string };

export async function checkDuplicateBeforeParseAction(rawText: string): Promise<DuplicateCheckResult> {
  await requireAdmin();
  const normRaw = normalize(rawText.trim());
  if (normRaw.length < 15) return { duplicate: false };

  // Fetch all stems and compare in JS — no DB-side normalization quirks
  const allQuestions = await db.question.findMany({ select: { id: true, stem: true } });
  for (const q of allQuestions) {
    const normStem = normalize(q.stem);
    // Require stem to be at least 15 chars to avoid short-stem false positives
    if (normStem.length < 15) continue;
    if (normRaw.includes(normStem)) {
      return { duplicate: true, existingId: q.id, existingStem: q.stem };
    }
  }
  return { duplicate: false };
}

export async function parseQuestionAction(rawText: string): Promise<WizardParseResult> {
  await requireAdmin();
  if (!rawText?.trim() || rawText.trim().length < 20) {
    return { ok: false, error: "טקסט קצר מדי" };
  }
  try {
    const parsed = await parseQuestion(rawText);
    return { ok: true, parsed };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg };
  }
}

export async function parseMultipleQuestionsAction(rawText: string): Promise<WizardMultiParseResult> {
  await requireAdmin();
  if (!rawText?.trim() || rawText.trim().length < 20) {
    return { ok: false, error: "טקסט קצר מדי" };
  }
  try {
    const parsed = await parseMultipleQuestions(rawText);
    if (parsed.length === 0) return { ok: false, error: "לא זוהו שאלות בטקסט" };
    return { ok: true, parsed };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg };
  }
}

export type BatchDupeResult = Array<{ existingId: number; existingStem: string } | null>;

export async function checkBatchDuplicatesAction(stems: string[]): Promise<BatchDupeResult> {
  await requireAdmin();
  if (stems.length === 0) return [];
  const allQuestions = await db.question.findMany({ select: { id: true, stem: true } });
  const existingNormed = allQuestions.map((q) => ({ id: q.id, norm: normalize(q.stem) }));
  return stems.map((stem) => {
    const normStem = normalize(stem);
    if (normStem.length < 15) return null;
    const found = existingNormed.find((q) => q.norm === normStem);
    return found ? { existingId: found.id, existingStem: stem } : null;
  });
}

export async function saveWizardQuestionAction(formData: FormData) {
  const me = await requireAdmin();
  const { stem, optionA, optionB, optionC, optionD } = normalizeQuestionFields({
    stem: String(formData.get("stem") ?? "").trim(),
    optionA: String(formData.get("optionA") ?? "").trim(),
    optionB: String(formData.get("optionB") ?? "").trim(),
    optionC: String(formData.get("optionC") ?? "").trim(),
    optionD: String(formData.get("optionD") ?? "").trim(),
  });
  const rawCorrectAnswer = formData.get("correctAnswer");
  const correctAnswer =
    rawCorrectAnswer === "A" || rawCorrectAnswer === "B" || rawCorrectAnswer === "C" || rawCorrectAnswer === "D"
      ? rawCorrectAnswer
      : null;

  if (!stem || !optionA || !optionB || !optionC || !optionD) {
    throw new Error("All fields required");
  }

  const sourceInstitution = String(formData.get("sourceInstitution") ?? "").trim();
  const sourceYear = String(formData.get("sourceYear") ?? "").trim();
  const sourceSuffix = String(formData.get("sourceSuffix") ?? "").trim();
  const source = sourceInstitution && sourceYear
    ? sourceSuffix ? `${sourceInstitution} ${sourceYear} ${sourceSuffix}` : `${sourceInstitution} ${sourceYear}`
    : null;

  const imageAlt = String(formData.get("imageAlt") ?? "").trim() || null;
  const imageFile = formData.get("image");
  let imageUrl: string | null = null;
  let imagePath: string | null = null;
  if (imageFile instanceof File && imageFile.size > 0) {
    try {
      const uploaded = await uploadQuestionImage(imageFile);
      imageUrl = uploaded.url;
      imagePath = uploaded.path;
    } catch (e) {
      if (e instanceof ImageValidationError) throw e;
      throw new Error(`העלאת התמונה נכשלה: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const videoUrlRaw = String(formData.get("videoUrl") ?? "").trim();
  const videoUrl = videoUrlRaw ? validateVideoUrl(videoUrlRaw) : null;

  // Placeholder chapter — RAG will overwrite chapterId/chapterIds from evidence
  const chapter = await db.chapter.findFirst({ orderBy: { number: "asc" } });
  if (!chapter) throw new Error("No chapters in DB — run db:seed first");

  const created = await db.question.create({
    data: {
      chapterId: chapter.id,
      chapterIds: [chapter.id], // placeholder; RAG will overwrite from evidence
      stem,
      optionA,
      optionB,
      optionC,
      optionD,
      correctAnswer,
      source,
      imageUrl,
      imagePath,
      imageAlt,
      videoUrl,
      createdById: me.id,
    },
  });

  // Enqueue a generation job — admin runs it from the Queue Center.
  await db.answerGenerationJob.create({
    data: { questionId: created.id, kind: "INITIAL", createdById: me.id },
  });

  redirect(`/history/${created.id}`);
}

export type CreateSingleResult =
  | { ok: true; id: number }
  | { ok: false; error: string };

/** Same as saveWizardQuestionAction but returns the new question id instead of redirecting. */
export async function createSingleQuestionAction(formData: FormData): Promise<CreateSingleResult> {
  const me = await requireAdmin();
  const { stem, optionA, optionB, optionC, optionD } = normalizeQuestionFields({
    stem: String(formData.get("stem") ?? "").trim(),
    optionA: String(formData.get("optionA") ?? "").trim(),
    optionB: String(formData.get("optionB") ?? "").trim(),
    optionC: String(formData.get("optionC") ?? "").trim(),
    optionD: String(formData.get("optionD") ?? "").trim(),
  });
  const rawCorrectAnswer = formData.get("correctAnswer");
  const correctAnswer =
    rawCorrectAnswer === "A" || rawCorrectAnswer === "B" || rawCorrectAnswer === "C" || rawCorrectAnswer === "D"
      ? rawCorrectAnswer
      : null;

  if (!stem || !optionA || !optionB || !optionC || !optionD) {
    return { ok: false, error: "כל השדות חובה" };
  }

  const sourceInstitution = String(formData.get("sourceInstitution") ?? "").trim();
  const sourceYear = String(formData.get("sourceYear") ?? "").trim();
  const sourceSuffix = String(formData.get("sourceSuffix") ?? "").trim();
  const source = sourceInstitution && sourceYear
    ? sourceSuffix ? `${sourceInstitution} ${sourceYear} ${sourceSuffix}` : `${sourceInstitution} ${sourceYear}`
    : null;

  const imageAlt = String(formData.get("imageAlt") ?? "").trim() || null;
  const imageFile = formData.get("image");
  let imageUrl: string | null = null;
  let imagePath: string | null = null;
  if (imageFile instanceof File && imageFile.size > 0) {
    try {
      const uploaded = await uploadQuestionImage(imageFile);
      imageUrl = uploaded.url;
      imagePath = uploaded.path;
    } catch (e) {
      if (e instanceof ImageValidationError) return { ok: false, error: `העלאת התמונה נכשלה: ${e instanceof Error ? e.message : String(e)}` };
      return { ok: false, error: `העלאת התמונה נכשלה: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  const videoUrlRaw = String(formData.get("videoUrl") ?? "").trim();
  let videoUrl: string | null = null;
  try {
    videoUrl = videoUrlRaw ? validateVideoUrl(videoUrlRaw) : null;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  const chapter = await db.chapter.findFirst({ orderBy: { number: "asc" } });
  if (!chapter) return { ok: false, error: "No chapters in DB" };

  const created = await db.question.create({
    data: {
      chapterId: chapter.id,
      chapterIds: [chapter.id],
      stem, optionA, optionB, optionC, optionD,
      correctAnswer, source,
      imageUrl, imagePath, imageAlt, videoUrl,
      createdById: me.id,
    },
  });

  await db.answerGenerationJob.create({
    data: { questionId: created.id, kind: "INITIAL", createdById: me.id },
  });

  return { ok: true, id: created.id };
}

export async function updateQuestionImageAction(formData: FormData) {
  await requireAdmin();
  const questionId = Number(formData.get("questionId"));
  if (!Number.isFinite(questionId)) throw new Error("Invalid questionId");
  const intent = String(formData.get("intent") ?? "save"); // "save" | "remove"
  const imageAlt = String(formData.get("imageAlt") ?? "").trim() || null;

  const existing = await db.question.findUnique({
    where: { id: questionId },
    select: { imagePath: true, imageAlt: true, geminiAnswer: { select: { id: true } } },
  });
  if (!existing) throw new Error("Question not found");

  if (intent === "remove") {
    if (existing.imagePath) await deleteQuestionImage(existing.imagePath);
    await db.question.update({
      where: { id: questionId },
      data: { imageUrl: null, imagePath: null, imageAlt: null },
    });
    redirect(`/history/${questionId}`);
  }

  const imageFile = formData.get("image");
  if (imageFile instanceof File && imageFile.size > 0) {
    let uploaded;
    try {
      uploaded = await uploadQuestionImage(imageFile);
    } catch (e) {
      if (e instanceof ImageValidationError) throw e;
      throw new Error(`העלאת התמונה נכשלה: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (existing.imagePath) await deleteQuestionImage(existing.imagePath);
    // The form echoes the previous alt text back; for a replaced image that
    // text (possibly the generated description, see rag/answer.ts) describes
    // the old figure. Drop it so the next generation describes the new one.
    const altForNewImage = existing.imagePath && imageAlt === existing.imageAlt ? null : imageAlt;
    await db.question.update({
      where: { id: questionId },
      // An attached image resolves a missing-image flag.
      data: { imageUrl: uploaded.url, imagePath: uploaded.path, imageAlt: altForNewImage, missingImage: false },
    });
    // The live answer was written without this figure: queue a regeneration
    // (staged as a candidate for review) unless a job is already open.
    if (existing.geminiAnswer) {
      const open = await db.answerGenerationJob.findFirst({
        where: { questionId, status: { in: ["PENDING", "PROCESSING"] } },
        select: { id: true },
      });
      if (!open) {
        await db.answerGenerationJob.create({
          data: {
            questionId,
            kind: "REGENERATE",
            regenerationHint: "נוסף/הוחלף איור לשאלה — ענה בהתאם לאיור המצורף.",
          },
        });
      }
    }
  } else {
    // Just alt-text update
    await db.question.update({
      where: { id: questionId },
      data: { imageAlt },
    });
  }
  redirect(`/history/${questionId}`);
}

export async function updateQuestionVideoAction(formData: FormData) {
  await requireAdmin();
  const questionId = Number(formData.get("questionId"));
  if (!Number.isFinite(questionId)) throw new Error("Invalid questionId");
  const intent = String(formData.get("intent") ?? "save"); // "save" | "remove"

  if (intent === "remove") {
    await db.question.update({ where: { id: questionId }, data: { videoUrl: null } });
    redirect(`/history/${questionId}`);
  }

  const raw = String(formData.get("videoUrl") ?? "").trim();
  const videoUrl = raw ? validateVideoUrl(raw) : null;
  await db.question.update({ where: { id: questionId }, data: { videoUrl } });
  redirect(`/history/${questionId}`);
}

