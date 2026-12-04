/**
 * Attach images found in the source exams to questions imported without them.
 * Input: a JSON file mapping question id -> local image path (png/jpg).
 * For each: uploads to Firebase Storage, sets imageUrl/imagePath, clears
 * missingImage and imageAlt (regenerated from the new image on the next run),
 * and queues the answer: REGENERATE when one exists (staged as a candidate),
 * INITIAL otherwise. Questions with an open job are not re-queued.
 *
 *   npx tsx scripts/question-import/attach-images.ts <map.json> [--dry-run]
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { nanoid } from "nanoid";
import { getApps, initializeApp, cert } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";

const db = new PrismaClient();
const HINT = "נוסף לשאלה האיור החסר — ענה בהתאם לאיור המצורף.";
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg" };

function bucket() {
  if (!getApps().length) {
    const creds = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON!) as {
      project_id: string;
      client_email: string;
      private_key: string;
    };
    initializeApp({
      credential: cert({
        projectId: creds.project_id,
        clientEmail: creds.client_email,
        privateKey: creds.private_key.replace(/\\n/g, "\n"),
      }),
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    });
  }
  return getStorage().bucket();
}

async function upload(file: string) {
  const ext = path.extname(file).toLowerCase();
  const contentType = MIME[ext];
  if (!contentType) throw new Error(`unsupported image type: ${file}`);
  const b = bucket();
  const objPath = `questions/${nanoid()}${ext === ".jpeg" ? ".jpg" : ext}`;
  const token = randomUUID();
  await b.file(objPath).save(await readFile(file), {
    contentType,
    resumable: false,
    metadata: { cacheControl: "public, max-age=31536000, immutable", metadata: { firebaseStorageDownloadTokens: token } },
  });
  return {
    path: objPath,
    url: `https://firebasestorage.googleapis.com/v0/b/${b.name}/o/${encodeURIComponent(objPath)}?alt=media&token=${token}`,
  };
}

async function main() {
  const [mapFile] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const dryRun = process.argv.includes("--dry-run");
  if (!mapFile) throw new Error("usage: attach-images.ts <map.json> [--dry-run]");
  const map = JSON.parse(await readFile(mapFile, "utf8")) as Record<string, string>;

  for (const [idStr, file] of Object.entries(map)) {
    const id = Number(idStr);
    const q = await db.question.findUnique({
      where: { id },
      select: {
        imageUrl: true,
        geminiAnswer: { select: { id: true } },
        generationJobs: { where: { status: { in: ["PENDING", "PROCESSING"] } }, select: { id: true } },
      },
    });
    if (!q) {
      console.log(`Q${id}: not found, skipped`);
      continue;
    }
    if (q.imageUrl) {
      console.log(`Q${id}: already has an image, skipped`);
      continue;
    }
    await readFile(file); // fail early on a bad path
    const kind = q.geminiAnswer ? "REGENERATE" : "INITIAL";
    const queue = q.generationJobs.length === 0;
    console.log(`Q${id}: ${path.basename(file)} -> ${queue ? `queue ${kind}` : "job already open"}`);
    if (dryRun) continue;
    const img = await upload(file);
    await db.question.update({
      where: { id },
      data: { imageUrl: img.url, imagePath: img.path, imageAlt: null, missingImage: false },
    });
    if (queue) {
      await db.answerGenerationJob.create({
        data: { questionId: id, kind, regenerationHint: kind === "REGENERATE" ? HINT : null },
      });
    }
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
