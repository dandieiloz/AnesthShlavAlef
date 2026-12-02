/**
 * Replace (or clear) one question's image and optionally its stem.
 * Usage: npx tsx --env-file=.env scripts/question-import/replace-image.ts <id> <png|-> [stemFile]
 *   png "-" clears the image. stemFile: UTF-8 text file holding the new stem.
 */
import { PrismaClient } from "@prisma/client";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { nanoid } from "nanoid";
import { getApps, initializeApp, cert } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";

function bucket() {
  if (!getApps().length) {
    const c = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON!) as { project_id: string; client_email: string; private_key: string };
    initializeApp({ credential: cert({ projectId: c.project_id, clientEmail: c.client_email, privateKey: c.private_key.replace(/\\n/g, "\n") }), storageBucket: process.env.FIREBASE_STORAGE_BUCKET });
  }
  return getStorage().bucket();
}

async function main() {
  const [idArg, png, stemFile] = process.argv.slice(2);
  const id = Number(idArg);
  const db = new PrismaClient();
  const q = await db.question.findUniqueOrThrow({ where: { id }, select: { imagePath: true } });
  const data: { imageUrl?: string | null; imagePath?: string | null; stem?: string } = {};
  if (png === "-") Object.assign(data, { imageUrl: null, imagePath: null });
  else if (png) {
    const b = bucket();
    const objPath = `questions/${nanoid()}.png`;
    const token = randomUUID();
    await b.file(objPath).save(await readFile(png), {
      contentType: "image/png",
      resumable: false,
      metadata: { cacheControl: "public, max-age=31536000, immutable", metadata: { firebaseStorageDownloadTokens: token } },
    });
    Object.assign(data, { imagePath: objPath, imageUrl: `https://firebasestorage.googleapis.com/v0/b/${b.name}/o/${encodeURIComponent(objPath)}?alt=media&token=${token}` });
  }
  if (stemFile) data.stem = (await readFile(stemFile, "utf8")).trim();
  await db.question.update({ where: { id }, data });
  if (data.imagePath !== undefined && q.imagePath) await bucket().file(q.imagePath).delete({ ignoreNotFound: true });
  console.log(`updated #${id}: ${Object.keys(data).join(", ")}`);
  await db.$disconnect();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
