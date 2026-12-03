/**
 * Flash-vs-Pro comparison on keyed questions. Nothing is written to the DB.
 *
 * For each test question it runs retrieval + rerank ONCE, then sends the
 * identical chunk set to Flash and to Pro (same prompt/schema as production),
 * so any difference comes from the model, not from retrieval. It also keeps the
 * stored (live) Pro answer as a third reference.
 *
 *   npx tsx scripts/compare-flash-pro.ts <outDir> [--n 20] [--ids 1,2,3] [--no-pro]
 *
 * Writes <outDir>/results.json and <outDir>/report.md.
 */
import "dotenv/config";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { db } from "@/lib/db";
import { FLASH_MODEL, GEN_MODEL, setUsageListener } from "@/lib/gemini";
import { retrieveCandidates } from "@/lib/rag/retrieve";
import { rerankWithFlashJudge, pickDiverseTopN } from "@/lib/rag/rerank";
import { runGenerationPass } from "@/lib/rag/answer";
import type { RetrievedChunk, StructuredAnswer } from "@/lib/rag/types";

// Mirrors src/lib/rag/answer.ts
const PER_QUERY_K = 30;
const RERANK_POOL = 25;
const TOP_K_GEN = 15;
const MAX_CHUNKS_PER_CHAPTER = 5;

// USD per 1M tokens; thought tokens are billed as output. Override via env.
const PRICE: Record<string, { in: number; out: number }> = {
  [FLASH_MODEL]: { in: Number(process.env.PRICE_FLASH_IN ?? 0.5), out: Number(process.env.PRICE_FLASH_OUT ?? 3) },
  [GEN_MODEL]: { in: Number(process.env.PRICE_PRO_IN ?? 2), out: Number(process.env.PRICE_PRO_OUT ?? 12) },
};

type Usage = { input: number; output: number; thought: number; calls: number };
const zero = (): Usage => ({ input: 0, output: 0, thought: 0, calls: 0 });
const usageCtx = new AsyncLocalStorage<Usage>();
setUsageListener((_model, u) => {
  const acc = usageCtx.getStore();
  if (!acc) return;
  acc.input += u?.total_input_tokens ?? 0;
  acc.output += u?.total_output_tokens ?? 0;
  acc.thought += u?.total_thought_tokens ?? 0;
  acc.calls++;
});
const cost = (model: string, u: Usage) =>
  (u.input * PRICE[model].in + (u.output + u.thought) * PRICE[model].out) / 1e6;

// ─── Test-set selection ──────────────────────────────────────────────────────
// 12 questions where live Pro agrees with the key (can Flash match Pro on the
// normal case?) and 8 where it disagrees (hard cases: confident-wrong, figure,
// insufficient-evidence, numeric). One question per chapter where possible,
// deterministic so reruns hit the same set.
type Cand = { id: number; ch: number; agree: boolean; img: boolean; conf: number; insuff: boolean; num: boolean; len: number };

function pick(pool: Cand[], n: number, used: Set<number>, chapters: Set<number>, f: (c: Cand) => boolean): Cand[] {
  const out: Cand[] = [];
  for (const c of pool) {
    if (out.length === n) break;
    if (used.has(c.id) || chapters.has(c.ch) || !f(c)) continue;
    out.push(c);
    used.add(c.id);
    chapters.add(c.ch);
  }
  return out;
}

async function selectTestSet(n: number): Promise<{ id: number; bucket: string }[]> {
  const rows = await db.$queryRawUnsafe<Cand[]>(`
    SELECT q.id, q."chapterId" AS ch, (q."correctAnswer" = ga."correctAnswer") AS agree,
           (q."imageUrl" IS NOT NULL) AS img, ga.confidence::float AS conf,
           ga."insufficientEvidence" AS insuff,
           (q."optionA"||q."optionB"||q."optionC"||q."optionD") ~ '[0-9]' AS num,
           length(q.stem) AS len
    FROM "Question" q JOIN "GeminiAnswer" ga ON ga."questionId" = q.id
    WHERE q."correctAnswer" IS NOT NULL AND ga."algorithmVersion" = 4 AND NOT q.disabled
    ORDER BY md5(q.id::text)`); // stable pseudo-random order
  const used = new Set<number>();
  const chapters = new Set<number>();
  const agree = rows.filter((r) => r.agree);
  const dis = rows.filter((r) => !r.agree);
  const scale = (k: number) => Math.max(1, Math.round((k * n) / 20));
  const buckets: [string, Cand[]][] = [
    ["pro-wrong:confident", pick(dis, scale(2), used, chapters, (c) => !c.insuff && c.conf >= 0.95 && !c.img)],
    ["pro-wrong:figure", pick(dis, scale(2), used, chapters, (c) => c.img)],
    ["pro-wrong:insufficient", pick(dis, scale(2), used, chapters, (c) => c.insuff)],
    ["pro-wrong:numeric", pick(dis, scale(2), used, chapters, (c) => c.num && !c.insuff)],
    ["pro-right:figure", pick(agree, scale(2), used, chapters, (c) => c.img)],
    ["pro-right:numeric", pick(agree, scale(3), used, chapters, (c) => c.num && !c.img)],
    ["pro-right:long-stem", pick(agree, scale(2), used, chapters, (c) => c.len > 200 && !c.img)],
    ["pro-right:low-conf", pick(agree, scale(1), used, chapters, (c) => c.conf < 0.95)],
    ["pro-right:typical", pick(agree, scale(4), used, chapters, (c) => !c.img)],
  ];
  return buckets.flatMap(([bucket, cs]) => cs.map((c) => ({ id: c.id, bucket }))).slice(0, n);
}

// ─── Quality signals ─────────────────────────────────────────────────────────
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Fraction of evidence quotes that appear (near-)verbatim in the chunks sent. */
function quoteFidelity(a: StructuredAnswer, chunks: RetrievedChunk[]): number {
  if (a.evidence.length === 0) return 0;
  const hay = norm(chunks.map((c) => c.text).join(" "));
  const ok = a.evidence.filter((e) => {
    const q = norm(e.quote);
    if (q.length < 20) return hay.includes(q);
    // allow small edits: accept if the first and last 40% both match
    const k = Math.floor(q.length * 0.4);
    return hay.includes(q) || (hay.includes(q.slice(0, k)) && hay.includes(q.slice(-k)));
  });
  return ok.length / a.evidence.length;
}
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

type Run = {
  model: string;
  answer: StructuredAnswer | null;
  error?: string;
  ms: number;
  usage: Usage;
  usd: number;
  quoteFidelity: number;
  explanationWords: number;
};

async function runModel(model: string, chunks: RetrievedChunk[], q: Parameters<typeof runGenerationPass>[2]): Promise<Run> {
  const usage = zero();
  const t0 = Date.now();
  try {
    const answer = await usageCtx.run(usage, () => runGenerationPass(model, chunks, q));
    return {
      model, answer, ms: Date.now() - t0, usage, usd: cost(model, usage),
      quoteFidelity: quoteFidelity(answer, chunks), explanationWords: words(answer.explanation),
    };
  } catch (e) {
    return { model, answer: null, error: (e as Error).message.slice(0, 300), ms: Date.now() - t0, usage, usd: cost(model, usage), quoteFidelity: 0, explanationWords: 0 };
  }
}

async function main() {
  const args = process.argv.slice(2);
  const outDir = args[0];
  if (!outDir || outDir.startsWith("--")) throw new Error("usage: compare-flash-pro.ts <outDir> [--n 20] [--ids 1,2] [--no-pro]");
  const n = Number(args[args.indexOf("--n") + 1] ?? 20) || 20;
  const idsArg = args.includes("--ids") ? args[args.indexOf("--ids") + 1] : null;
  const withPro = !args.includes("--no-pro");
  mkdirSync(outDir, { recursive: true });

  const set = idsArg ? idsArg.split(",").map((id) => ({ id: Number(id), bucket: "manual" })) : await selectTestSet(n);
  console.log(`Test set (${set.length}):`, set.map((s) => `${s.id}[${s.bucket}]`).join(" "));

  const results: unknown[] = [];
  const CONCURRENCY = 4;
  let next = 0;
  async function worker() {
    while (next < set.length) {
      const { id, bucket } = set[next++];
      const q = await db.question.findUniqueOrThrow({ where: { id }, include: { geminiAnswer: true } });
      const hebrewQuery = [q.stem, "א.", q.optionA, "ב.", q.optionB, "ג.", q.optionC, "ד.", q.optionD].join(" ");
      const rerankQuery = [q.stem, `א. ${q.optionA}`, `ב. ${q.optionB}`, `ג. ${q.optionC}`, `ד. ${q.optionD}`].join("\n");

      const retrievalUsage = zero();
      const t0 = Date.now();
      const chunks = await usageCtx.run(retrievalUsage, async () => {
        const cands = await retrieveCandidates({ hebrewQuery, englishQuery: q.stemEn, perQueryK: PER_QUERY_K });
        const pool = await rerankWithFlashJudge(rerankQuery, cands, RERANK_POOL);
        return pickDiverseTopN(pool, TOP_K_GEN, MAX_CHUNKS_PER_CHAPTER);
      });
      const retrievalMs = Date.now() - t0;

      const input = { stem: q.stem, optionA: q.optionA, optionB: q.optionB, optionC: q.optionC, optionD: q.optionD, imageUrl: q.imageUrl };
      const [flash, pro] = await Promise.all([
        runModel(FLASH_MODEL, chunks, input),
        withPro ? runModel(GEN_MODEL, chunks, input) : Promise.resolve(null),
      ]);
      const live = q.geminiAnswer;
      const row = {
        id, bucket, key: q.correctAnswer, hasImage: !!q.imageUrl,
        retrieval: { ms: retrievalMs, usage: retrievalUsage, usd: cost(FLASH_MODEL, retrievalUsage), chapters: [...new Set(chunks.map((c) => c.chapterNumber))] },
        livePro: live && { answer: live.correctAnswer, confidence: live.confidence, insufficient: live.insufficientEvidence, explanation: live.explanation, whyOthersWrong: live.whyOthersWrong, evidence: live.evidence },
        flash, pro,
        stem: q.stem, options: { A: q.optionA, B: q.optionB, C: q.optionC, D: q.optionD },
      };
      results.push(row);
      const fa = flash.answer?.correctAnswer ?? "ERR";
      console.log(`#${id} [${bucket}] key=${q.correctAnswer} live=${live?.correctAnswer} flash=${fa}${flash.answer?.insufficientEvidence ? "(insuff)" : ""} ${(flash.ms / 1000).toFixed(0)}s` +
        (pro ? ` pro=${pro.answer?.correctAnswer ?? "ERR"}${pro.answer?.insufficientEvidence ? "(insuff)" : ""} ${(pro.ms / 1000).toFixed(0)}s` : ""));
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  writeFileSync(join(outDir, "results.json"), JSON.stringify(results, null, 2));
  console.log(`\nWrote ${join(outDir, "results.json")}`);
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
