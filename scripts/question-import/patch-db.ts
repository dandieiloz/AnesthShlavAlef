/**
 * Patch already-imported questions: { "<id>": { stem?, optionA?, ..., correctAnswer?, disabled? } }
 * Usage: npx tsx scripts/question-import/patch-db.ts <patch.json>
 */
import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";

const ALLOWED = new Set(["stem", "optionA", "optionB", "optionC", "optionD", "correctAnswer", "disabled", "source"]);
const patch = JSON.parse(readFileSync(process.argv[2], "utf8").replace(/^\s+/, "")) as Record<string, Record<string, unknown>>;
const db = new PrismaClient();
(async () => {
  for (const [id, data] of Object.entries(patch)) {
    for (const k of Object.keys(data)) if (!ALLOWED.has(k)) throw new Error(`field ${k} not allowed`);
    await db.question.update({ where: { id: Number(id) }, data });
    console.log(`patched #${id}: ${Object.keys(data).join(", ")}`);
  }
  await db.$disconnect();
})();
