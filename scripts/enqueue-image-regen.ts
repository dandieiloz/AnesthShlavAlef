/**
 * Enqueue REGENERATE jobs for image questions whose live answer was written
 * without seeing the image:
 *   - answers older than algorithm v4 (the first version that sent the image
 *     to the model), and
 *   - answers generated before the image was uploaded (image object's
 *     creation time in Firebase Storage > answer.generatedAt).
 *
 *   npx tsx scripts/enqueue-image-regen.ts [--dry-run]
 *
 * Skips questions with an open PENDING/PROCESSING job. Run the jobs from
 * /admin/queue; each stages a candidate at /admin/candidates for review.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { getApps, initializeApp, cert } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";

const db = new PrismaClient();
const HINT = "השאלה כוללת איור — ענה בהתאם לאיור המצורף.";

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

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const rows = await db.question.findMany({
    where: { imageUrl: { not: null }, geminiAnswer: { isNot: null } },
    select: {
      id: true,
      imagePath: true,
      geminiAnswer: { select: { algorithmVersion: true, generatedAt: true } },
      generationJobs: { where: { status: { in: ["PENDING", "PROCESSING"] } }, select: { id: true } },
    },
    orderBy: { id: "asc" },
  });

  const toEnqueue: { id: number; reason: string }[] = [];
  let open = 0;
  for (const q of rows) {
    const a = q.geminiAnswer!;
    let reason: string | null = a.algorithmVersion < 4 ? `answer v${a.algorithmVersion} (pre-image)` : null;
    if (!reason && q.imagePath) {
      try {
        const [meta] = await bucket().file(q.imagePath).getMetadata();
        const created = meta.timeCreated ? new Date(meta.timeCreated) : null;
        if (created && created > a.generatedAt) {
          reason = `image uploaded ${created.toISOString().slice(0, 10)} after answer ${a.generatedAt.toISOString().slice(0, 10)}`;
        }
      } catch (e) {
        console.warn(`Q${q.id}: image metadata unavailable (${(e as Error).message})`);
      }
    }
    if (!reason) continue;
    if (q.generationJobs.length > 0) {
      open++;
      continue;
    }
    toEnqueue.push({ id: q.id, reason });
  }

  for (const q of toEnqueue) console.log(`Q${q.id}: ${q.reason}`);
  console.log(`${toEnqueue.length} to regenerate (${open} skipped: job already open), of ${rows.length} answered image questions.`);
  if (dryRun || toEnqueue.length === 0) return;
  const { count } = await db.answerGenerationJob.createMany({
    data: toEnqueue.map((q) => ({ questionId: q.id, kind: "REGENERATE" as const, regenerationHint: HINT })),
  });
  console.log(`Enqueued ${count} REGENERATE jobs.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
