/**
 * Set `source` on an id range from the manifest entry's source string
 * (avoids shell quoting of names like רמב"ם).
 * Usage: npx tsx scripts/question-import/set-source.ts <minId> <maxId> <manifestKey>
 */
import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";

const [min, max, key] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(".import-work/manifest.json", "utf8").replace(/^\s+/, "")) as { key: string; source: string }[];
const entry = manifest.find((m) => m.key === key);
if (!entry) throw new Error(`no manifest key ${key}`);
const db = new PrismaClient();
db.question
  .updateMany({ where: { id: { gte: +min, lte: +max } }, data: { source: entry.source } })
  .then((r) => console.log(`updated ${r.count} -> ${entry.source}`))
  .finally(() => db.$disconnect());
