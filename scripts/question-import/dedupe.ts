/**
 * Duplicate report for staged exams: compares every staged question against the
 * DB and against the other staged exams. Writes `dupes.json` into each work dir
 * ({ n, kind: "exact"|"fuzzy", score, against }) which import.ts honours.
 *
 * Exact  = same normalized stem (the app's own rule in saveMultipleQuestionsAction).
 * Fuzzy  = character-trigram Jaccard on stem+options >= 0.8 (catches retyped copies).
 *
 * Usage: npx tsx scripts/question-import/dedupe.ts <workDir> [<workDir> ...]
 */
import { PrismaClient } from "@prisma/client";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const normalize = (s: string) => s.toLowerCase().replace(/[\s.,\-/'"“”‘’?!:;()[\]{}<>|\\@#$%^&*+=~–—״׳]/g, "");
const grams = (s: string) => {
  const n = normalize(s);
  const g = new Set<string>();
  for (let i = 0; i + 3 <= n.length; i++) g.add(n.slice(i, i + 3));
  return g;
};
const jaccard = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [s, l] = a.size < b.size ? [a, b] : [b, a];
  for (const x of s) if (l.has(x)) inter++;
  return inter / (a.size + b.size - inter);
};

type Item = { key: string; norm: string; g: Set<string>; sg: Set<string>; og: Set<string>; nums: string; label: string };
// numbers in stem+options: same wording with different values (GCS, doses, gases) is a different question
const numsOf = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).sort().join(",");

async function main() {
  const dirs = process.argv.slice(2);
  const db = new PrismaClient();
  const rows = await db.question.findMany({ select: { id: true, stem: true, optionA: true, optionB: true, optionC: true, optionD: true, source: true } });
  await db.$disconnect();
  // exact key = stem + the SET of options (order-insensitive): generic stems like
  // "מה מהבאים נכון?" repeat across unrelated questions.
  const exactKey = (stem: string, opts: string[]) => normalize(stem) + "|" + opts.map(normalize).sort().join("|");
  const pool: Item[] = rows.map((r) => ({
    key: `db:${r.id}`,
    norm: exactKey(r.stem, [r.optionA, r.optionB, r.optionC, r.optionD]),
    g: grams([r.stem, r.optionA, r.optionB, r.optionC, r.optionD].join(" ")),
    sg: grams(r.stem),
    og: grams([r.optionA, r.optionB, r.optionC, r.optionD].sort().join(" ")),
    nums: numsOf([r.stem, r.optionA, r.optionB, r.optionC, r.optionD].join(" ")),
    label: `DB #${r.id} (${r.source ?? "?"})`,
  }));

  for (const dir of dirs) {
    const qs = JSON.parse(await readFile(path.join(dir, "final.json"), "utf8"));
    const dupes: { n: number; kind: string; score: number; against: string }[] = [];
    const mine: Item[] = [];
    const nearMisses: string[] = [];
    for (const q of qs) {
      const it: Item = {
        key: `${path.basename(dir)}:${q.n}`,
        norm: exactKey(q.stem, [q.optionA, q.optionB, q.optionC, q.optionD]),
        g: grams([q.stem, q.optionA, q.optionB, q.optionC, q.optionD].join(" ")),
        sg: grams(q.stem),
        og: grams([q.optionA, q.optionB, q.optionC, q.optionD].sort().join(" ")),
        nums: numsOf([q.stem, q.optionA, q.optionB, q.optionC, q.optionD].join(" ")),
        label: `${path.basename(dir)} #${q.n}`,
      };
      let best: { score: number; against: string; kind: string } | null = null;
      let near: { score: number; against: string } | null = null;
      for (const o of pool) {
        if (o.norm === it.norm) {
          best = { score: 1, against: o.label, kind: "exact" };
          break;
        }
        const s = jaccard(it.g, o.g);
        // edited copies: near-identical stem (long enough to be specific) + similar options
        const editedCopy = (s >= 0.6 && it.sg.size >= 25 && jaccard(it.sg, o.sg) >= 0.8) || (it.og.size >= 40 && jaccard(it.og, o.og) >= 0.85 && jaccard(it.sg, o.sg) >= 0.35);
        if ((s >= 0.7 || editedCopy) && it.nums === o.nums && (!best || s > best.score)) best = { score: s, against: o.label, kind: "fuzzy" };
        else if (s >= 0.6 && (!near || s > near.score)) near = { score: s, against: o.label };
      }
      if (best) dupes.push({ n: q.n, ...best, score: +best.score.toFixed(2) });
      else if (near) nearMisses.push(`   near #${q.n} ${near.score.toFixed(2)} ~ ${near.against} :: ${q.stem.slice(0, 50)}`);
      mine.push(it);
    }
    pool.push(...mine); // later dirs are also checked against earlier staged dirs
    await writeFile(path.join(dir, "dupes.json"), JSON.stringify(dupes, null, 1), "utf8");
    console.log(`${path.basename(dir)}: ${qs.length} staged, ${dupes.filter((d) => d.kind === "exact").length} exact dupes, ${dupes.filter((d) => d.kind === "fuzzy").length} fuzzy dupes -> ${qs.length - dupes.length} new`);
    for (const d of dupes) console.log(`   #${d.n} ${d.kind} ${d.score} ~ ${d.against}`);
    for (const l of nearMisses) console.log(l);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
