/**
 * Flag questions whose stem refers to a figure but that have no image
 * (Question.missingImage), for admins to attach the image from /admin/queue.
 * Skips questions an admin already marked "no image needed".
 *
 *   npx tsx scripts/flag-missing-images.ts [--dry-run]
 */
import "dotenv/config";
import { db } from "@/lib/db";
import { stemReferencesFigure } from "@/lib/missing-image";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const rows = await db.question.findMany({
    where: { imageUrl: null, videoUrl: null, imageNotNeeded: false, missingImage: false },
    select: { id: true, stem: true, source: true, disabled: true },
    orderBy: { id: "asc" },
  });
  const hits = rows.filter((q) => stemReferencesFigure(q.stem));
  for (const q of hits) {
    console.log(`${q.id}${q.disabled ? " [disabled]" : ""} | ${q.source ?? "-"} | ${q.stem.slice(0, 120).replace(/\n/g, " ")}`);
  }
  console.log(`${hits.length} of ${rows.length} image-less questions refer to a figure.`);
  if (dryRun || hits.length === 0) return;
  const { count } = await db.question.updateMany({
    where: { id: { in: hits.map((q) => q.id) } },
    data: { missingImage: true },
  });
  console.log(`Flagged ${count}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
