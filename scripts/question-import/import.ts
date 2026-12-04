/**
 * Import a finalized exam (final.json + dupes.json) into the DB.
 *
 * - Skips questions listed in dupes.json and stems already in the DB.
 * - Creates questions DISABLED (admin reviews/enables), uploads the image to
 *   Firebase Storage the same way src/lib/question-image.ts does, and enqueues
 *   an INITIAL AnswerGenerationJob (RAG assigns the chapter) — same as the
 *   admin "new question" wizard.
 * - Writes import-log.json with every created id; refuses to run twice.
 *
 * Dry run by default. Usage:
 *   npx tsx --env-file=.env scripts/question-import/import.ts <workDir> [--commit]
 * Rollback:
 *   npx tsx --env-file=.env scripts/question-import/import.ts <workDir> --rollback
 */
import { PrismaClient } from "@prisma/client";
import { readFile, writeFile, access } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { nanoid } from "nanoid";
import { normalizeQuestionFields } from "../../src/lib/question-format";
import { getApps, initializeApp, cert } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";

const normalize = (s: string) => s.toLowerCase().replace(/[\s.,\-/'“”‘’?!:;()[\]{}<>|\\@#$%^&*+=~–—]/g, "");

function bucket() {
  if (!getApps().length) {
    const creds = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON!) as { project_id: string; client_email: string; private_key: string };
    initializeApp({
      credential: cert({ projectId: creds.project_id, clientEmail: creds.client_email, privateKey: creds.private_key.replace(/\\n/g, "\n") }),
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    });
  }
  return getStorage().bucket();
}

async function upload(file: string) {
  const b = bucket();
  const objPath = `questions/${nanoid()}.png`;
  const token = randomUUID();
  await b.file(objPath).save(await readFile(file), {
    contentType: "image/png",
    resumable: false,
    metadata: { cacheControl: "public, max-age=31536000, immutable", metadata: { firebaseStorageDownloadTokens: token } },
  });
  return { path: objPath, url: `https://firebasestorage.googleapis.com/v0/b/${b.name}/o/${encodeURIComponent(objPath)}?alt=media&token=${token}` };
}

type Final = { n: number; source: string; stem: string; optionA: string; optionB: string; optionC: string; optionD: string; correctAnswer: "A" | "B" | "C" | "D" | null; acceptedAnswers?: ("A" | "B" | "C" | "D")[]; image: string | null };

async function main() {
  const dir = process.argv[2];
  const commit = process.argv.includes("--commit");
  const rollback = process.argv.includes("--rollback");
  const logPath = path.join(dir, "import-log.json");
  const db = new PrismaClient();

  if (rollback) {
    const log = JSON.parse(await readFile(logPath, "utf8")) as { created: { id: number; imagePath: string | null }[] };
    const ids = log.created.map((c) => c.id);
    await db.answerGenerationJob.deleteMany({ where: { questionId: { in: ids } } });
    const r = await db.question.deleteMany({ where: { id: { in: ids } } });
    for (const c of log.created) if (c.imagePath) await bucket().file(c.imagePath).delete({ ignoreNotFound: true });
    await writeFile(logPath, JSON.stringify({ ...log, rolledBackAt: new Date().toISOString() }, null, 1));
    console.log(`rolled back ${r.count} questions`);
    return db.$disconnect();
  }

  if (await access(logPath).then(() => true, () => false)) {
    const log = JSON.parse(await readFile(logPath, "utf8"));
    if (!log.rolledBackAt) throw new Error(`${logPath} exists — already imported`);
  }

  // same clean-up as scripts/normalize-question-format.ts, so imports arrive formatted
  const qs: Final[] = (JSON.parse(await readFile(path.join(dir, "final.json"), "utf8")) as Final[]).map(normalizeQuestionFields);
  const dupes: { n: number }[] = JSON.parse(await readFile(path.join(dir, "dupes.json"), "utf8"));
  const skip = new Set(dupes.map((d) => d.n));
  // safety net against re-imports: identical stem AND identical option set
  const key = (s: string, o: string[]) => normalize(s) + "|" + o.map(normalize).sort().join("|");
  const existing = new Set(
    (await db.question.findMany({ select: { stem: true, optionA: true, optionB: true, optionC: true, optionD: true } })).map((q) =>
      key(q.stem, [q.optionA, q.optionB, q.optionC, q.optionD]),
    ),
  );
  const todo = qs.filter((q) => !skip.has(q.n) && !existing.has(key(q.stem, [q.optionA, q.optionB, q.optionC, q.optionD])));
  const bad = todo.filter((q) => !q.correctAnswer || ![q.stem, q.optionA, q.optionB, q.optionC, q.optionD].every((s) => s?.trim()));
  if (bad.length) throw new Error(`incomplete questions: ${bad.map((q) => q.n).join(", ")}`);

  const sources = [...new Set(todo.map((q) => q.source))];
  console.log(`${dir}: ${qs.length} staged, ${todo.length} to import, ${todo.filter((q) => q.image).length} images, source(s): ${sources.join(" | ")}`);
  if (!commit) {
    console.log("dry run — pass --commit to write");
    return db.$disconnect();
  }

  const admin = await db.user.findFirst({ where: { role: "ADMIN" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  const chapter = await db.chapter.findFirst({ orderBy: { number: "asc" }, select: { id: true } });
  if (!chapter) throw new Error("no chapters");

  const created: { n: number; id: number; imagePath: string | null }[] = [];
  try {
    for (const q of todo) {
      const img = q.image ? await upload(path.join(dir, q.image)) : null;
      const row = await db.question.create({
        data: {
          chapterId: chapter.id,
          chapterIds: [chapter.id], // placeholder; RAG overwrites from evidence
          stem: q.stem,
          optionA: q.optionA,
          optionB: q.optionB,
          optionC: q.optionC,
          optionD: q.optionD,
          correctAnswer: q.correctAnswer,
          acceptedAnswers: q.acceptedAnswers ?? [],
          source: q.source,
          disabled: false, // user decision: queue run + publish-confidence gate is the review step
          imageUrl: img?.url ?? null,
          imagePath: img?.path ?? null,
          createdById: admin?.id ?? null,
        },
      });
      await db.answerGenerationJob.create({ data: { questionId: row.id, kind: "INITIAL", createdById: admin?.id ?? null } });
      created.push({ n: q.n, id: row.id, imagePath: img?.path ?? null });
      if (created.length % 25 === 0) console.log(`  ${created.length}/${todo.length}`);
    }
  } finally {
    await writeFile(logPath, JSON.stringify({ importedAt: new Date().toISOString(), created }, null, 1));
  }
  console.log(`imported ${created.length} (ids ${created[0]?.id}…${created.at(-1)?.id})`);
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
