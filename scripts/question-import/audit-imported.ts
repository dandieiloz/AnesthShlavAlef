/**
 * Re-check already-imported questions (id range) for duplicates against every
 * OTHER question in the DB, using the same rules as dedupe.ts.
 * Usage: npx tsx scripts/question-import/audit-imported.ts <minId> <maxId>
 */
import { PrismaClient } from "@prisma/client";

const normalize = (s: string) => s.toLowerCase().replace(/[\s.,\-/'"“”‘’?!:;()[\]{}<>|\\@#$%^&*+=~–—״׳]/g, "");
const grams = (s: string) => {
  const n = normalize(s);
  const g = new Set<string>();
  for (let i = 0; i + 3 <= n.length; i++) g.add(n.slice(i, i + 3));
  return g;
};
const jac = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let i = 0;
  for (const x of a) if (b.has(x)) i++;
  return i / (a.size + b.size - i);
};

async function main() {
  const [min, max] = process.argv.slice(2).map(Number);
  const db = new PrismaClient();
  const rows = await db.question.findMany({ select: { id: true, stem: true, optionA: true, optionB: true, optionC: true, optionD: true, source: true }, orderBy: { id: "asc" } });
  await db.$disconnect();
  const it = rows.map((r) => {
    const opts = [r.optionA, r.optionB, r.optionC, r.optionD];
    return { r, g: grams([r.stem, ...opts].join(" ")), sg: grams(r.stem), og: grams([...opts].sort().join(" ")) };
  });
  for (const a of it.filter((x) => x.r.id >= min && x.r.id <= max)) {
    let best: { id: number; s: number; src: string | null } | null = null;
    for (const b of it) {
      if (b.r.id >= a.r.id) continue; // only compare to earlier rows
      const s = jac(a.g, b.g);
      const dup = s >= 0.7 || (s >= 0.6 && a.sg.size >= 25 && jac(a.sg, b.sg) >= 0.8) || (a.og.size >= 40 && jac(a.og, b.og) >= 0.85 && jac(a.sg, b.sg) >= 0.35);
      if (dup && (!best || s > best.s)) best = { id: b.r.id, s, src: b.r.source };
    }
    if (best) console.log(`${a.r.id}\t~ ${best.id}\t${best.s.toFixed(2)}\t${best.src}\t:: ${a.r.stem.slice(0, 50).replace(/\n/g, " ")}`);
  }
}
main();
