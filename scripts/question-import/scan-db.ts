/**
 * Scan imported questions for text artefacts left by PDF/Word extraction.
 * Usage: npx tsx scripts/question-import/scan-db.ts <minId> <maxId>
 */
import { PrismaClient } from "@prisma/client";

const REV = new Set(["המ", "לש", "לע", "םע", "יכ", "ןיב", "הז", "ינפל", "ירחא", "רשאכ", "הנוכנה", "ןוכנ", "םא", "ךרד", "לכ", "אל", "וא"]);
const checks: [string, (s: string) => boolean][] = [
  ["reversed-hebrew", (s) => s.split(/\s+/).filter((w) => /^[ךםןףץ][֐-׿]/.test(w) || REV.has(w.replace(/[^֐-׿]/g, ""))).length >= 2],
  ["leading-?", (s) => /^\s*\?/.test(s)],
  ["dot-before-latin", (s) => /(^|\s)\.[A-Za-z]/.test(s)],
  ["hyphen-after-latin", (s) => /[֐-׿] [A-Za-z0-9][^֐-׿\n]*-(\s|$)/.test(s)],
  ["empty-parens", (s) => /\(\s*\)/.test(s)],
  ["option-letter-left", (s) => /^\s*[אבגד]\s*\.\s/.test(s)],
];

(async () => {
  const [min, max] = process.argv.slice(2).map(Number);
  const db = new PrismaClient();
  const rows = await db.question.findMany({ where: { id: { gte: min, lte: max } }, select: { id: true, stem: true, optionA: true, optionB: true, optionC: true, optionD: true, source: true } });
  let n = 0;
  for (const r of rows)
    for (const f of ["stem", "optionA", "optionB", "optionC", "optionD"] as const)
      for (const line of r[f].split("\n"))
        for (const [name, test] of checks)
          if (test(line)) {
            n++;
            console.log(`${r.id}\t${f}\t${name}\t${line.slice(0, 110)}`);
          }
  console.log(`${n} findings in ${rows.length} questions`);
  await db.$disconnect();
})();
