/**
 * Heuristic parser: dump.txt (from docx-dump.ts) -> parsed.json + flag report.
 *
 * 1. Find question STARTS, from any of:
 *    - a typed number "N." matching the expected next question number
 *      (and not simply the next option number in the current block),
 *    - a Word list (numId) whose lines mostly end with "?"/":" (the stem list),
 *    - a line ending with "?" (fallback).
 *    Blocks with too few lines to hold options are merged into the next block.
 * 2. In each block, options are the trailing lines: either lines with a typed
 *    prefix (א. / 1. / A.) plus their wrapped continuation lines, or the
 *    trailing run of a shared Word list. Image-only lines between options are
 *    attached to the preceding option; images before the first option belong
 *    to the stem.
 * 3. The answer is the option carrying a formatting mark (highlight / shading /
 *    colour / bold) that no other option carries.
 *
 * Usage: npx tsx scripts/question-import/parse-dump.ts <workDir>
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

type Line = { p: number; num: string | null; raw: string; text: string; cov: Map<string, number>; len: number; images: string[] };
export type Q = {
  n: number;
  qnum?: number; // printed question number, when detected
  stem: string;
  options: string[];
  answer: "A" | "B" | "C" | "D" | null;
  images: string[];
  optionImages: string[][] | null;
  flags: string[];
  p: number;
};

const LETTER_PREFIX = /^\s*([אבגדהABCDEabcde])\s*[.)\-–]\s*/;
const DIGIT_PREFIX = /^\s*([1-6])\s*[.)\-–]\s+/;
const QNUM_PREFIX = /^\s*(\d{1,3})\s*[.)]\s*/;
const LETTERS = ["A", "B", "C", "D"] as const;
const LETTER_IDX: Record<string, number> = { א: 0, ב: 1, ג: 2, ד: 3, ה: 4, A: 0, B: 1, C: 2, D: 3, E: 4, a: 0, b: 1, c: 2, d: 3, e: 4 };

// --strip-red: some answer sheets annotate distractors with red explanations "(…)" — drop them
const STRIP_RED = process.argv.includes("--strip-red");
// --strip-color=cyan,green: drop runs highlighted in these colours (explanations, not answers)
const STRIP_COLORS = (process.argv.find((a) => a.startsWith("--strip-color="))?.split("=")[1] ?? "").split(",").filter(Boolean);
// --strip-brackets: drop [ … ] notes (also reversed ] … [ from RTL extraction)
const STRIP_BRACKETS = process.argv.includes("--strip-brackets");
// --pdf: a continuation line only belongs to the previous option if that line was wrapped (near full width)
const PDF = process.argv.includes("--pdf");
const stripBrackets = (s: string) =>
  STRIP_BRACKETS
    ? s
        .replace(/\[[^\[\]]*\]/g, "")
        .replace(/\][^\[\]]*\[/g, "")
        .replace(/\s*[\[\]][^\[\]]*$/, "")
        .replace(/^[^\[\]]*[\[\]]\s*/, (m) => (m.length < 60 && /^\s*\]/.test(m) ? "" : m))
        .replace(/\s+/g, " ")
        .trim()
    : s;
const isRed = (hex: string) => parseInt(hex.slice(0, 2), 16) >= 0xc0 && parseInt(hex.slice(2, 4), 16) < 0x70 && parseInt(hex.slice(4, 6), 16) < 0x70;

function parseLine(s: string): Line {
  const m = s.match(/^\[p(\d+)\](?: \{n:([^}]+)\})? ?(.*)$/)!;
  let raw = m[3];
  if (STRIP_RED)
    raw = raw
      .replace(/«([^ »]+) ([^»]*)»/g, (all, marks: string) => (marks.split(",").some((k) => k.startsWith("c:") && isRed(k.slice(2))) ? "" : all))
      .replace(/\(\s*\)/g, "");
  if (STRIP_COLORS.length)
    raw = raw.replace(/«([^ »]+) ([^»]*)»/g, (all, marks: string) => (marks.split(",").some((k) => STRIP_COLORS.includes(k.split(":")[1])) ? "" : all));
  const cov = new Map<string, number>();
  for (const mm of raw.matchAll(/«([^ »]+) ([^»]*)»/g)) {
    const n = mm[2].replace(/\s/g, "").length;
    for (const k of mm[1].split(",")) if (k !== "u") cov.set(k, (cov.get(k) ?? 0) + n);
  }
  const images = [...raw.matchAll(/\[IMG ([^\]]+)\]/g)].map((x) => x[1]);
  let text = raw
    .replace(/«[^ »]+ ([^»]*)»/g, "$1")
    .replace(/\[IMG [^\]]+\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (PDF) {
    // RTL extraction artefacts on mixed lines: "… .9" -> "9. …", "… .א" -> "א. …", "? …" -> "… ?"
    if (STRIP_BRACKETS) text = stripBrackets(text);
    text = text.replace(/^\.(\d{1,3}|[אבגדה])\s+/, "$1. ");
    // ")3 text" / "(2 text" / "-3 text" -> "3. text";  "Sepsis )א" -> "א. Sepsis"
    text = text.replace(/^[()\-]\s*(\d{1,3}|[אבגדה])\s+(?=\S)/, "$1. ");
    const tailParen = text.match(/^(.*\S)\s+[()]\s*([אבגדה]|\d)\s*$/);
    if (tailParen && !LETTER_PREFIX.test(text) && !QNUM_PREFIX.test(text)) text = `${tailParen[2]}. ${tailParen[1]}`;
    // "Fibrinolysis א." -> "א. Fibrinolysis"
    const tailLetter = text.match(/^(.*\S)\s+([אבגדה])\s*\.\s*$/);
    if (tailLetter && !LETTER_PREFIX.test(text)) text = `${tailLetter[2]}. ${tailLetter[1]}`;
    const tail = text.match(/^(.*\S)\s+\.\s*(\d{1,3}|[אבגדה])\s*$/);
    if (tail && !QNUM_PREFIX.test(text) && !LETTER_PREFIX.test(text)) text = `${tail[2]}. ${tail[1]}`;
    if (/^\?\s*\S/.test(text) && !/\?\s*$/.test(text)) text = text.replace(/^\?\s*/, "") + "?";
  }
  return { p: +m[1], num: m[2] ?? null, raw, text, cov, len: text.replace(/\s/g, "").length, images };
}

const endsQ = (t: string) => /[?:]\s*$/.test(t.replace(/\((?:עמוד|עמ'|פרק|page|p\.)[^)]*\)\s*$/i, "").replace(/\s*\d{1,3}\s*[-–]\s*\d{1,4}(?:\s*,\s*\d{1,4})*\s*$/, ""));
const imageOnly = (l: Line) => !l.text && l.images.length > 0;
const hasPrefix = (t: string) => LETTER_PREFIX.test(t) || DIGIT_PREFIX.test(t);
// lines that end a question's content (answer keys, references, explanations follow them)
const MARKER = /^\s*(?:תשובה(?:\s*נכונה)?\s*[:\-]?\s*[1-4אבגד](?![\w֐-׿])|תשובה\s*[:\-]|עמוד(?:ים)?\s*\d|עמ'\s*[,\d]|.*תשובה\s*נכו[ןנ]ה?\s*[:\-–]|pages?\s*\d|\(\d{2,4}(?:\s*[-–,]\s*\d+)*\)\s*$|הסבר\s*:|reference|ref\s*:|answer\s*:|רפרנס|מקור\s*:)/i;
const ANSWER_KEY = /^\s*(?:תשובה(?:\s*נכו[ןנ]ה?)?\s*[–-]?|answer)\s*[:\-]?\s*([1-4אבגדA-Da-d])(?![\w֐-׿])/i;
// section headings like "פרק 8" carry no question content
const HEADING = /^\s*(?:\d{2,4}(?:\s*-\s*\d{2,4})?\s*'עמ|(?:פרק|chapter)\s*[-–]?\s*\d+(?![^?]*\?\s*$).*|שאלה\s*\(עמו[^)]*\)\s*:?\s*|התשובה הנכונה\s*[אבגד]?\s*)$/i;

async function main() {
  const dir = process.argv[2];
  const lines = (await readFile(path.join(dir, "dump.txt"), "utf8")).split(/\r?\n/).filter(Boolean).map(parseLine).filter((l) => !HEADING.test(l.text));

  // PDF line-wrap width: lines at least this long were probably wrapped onto the next line
  const lens = lines.map((l) => l.text.length).filter((n) => n > 0).sort((a, b) => a - b);
  const wrapWidth = 0.8 * (lens[Math.floor(lens.length * 0.9)] ?? 80);

  // stem lists: numIds whose lines mostly end with ? or :
  const byNum = new Map<string, { total: number; q: number }>();
  for (const l of lines) {
    if (!l.num) continue;
    const id = l.num; // list id + level
    const s = byNum.get(id) ?? { total: 0, q: 0 };
    s.total++;
    if (endsQ(l.text)) s.q++;
    byNum.set(id, s);
  }
  const stemIds = new Set([...byNum].filter(([, s]) => s.total >= 3 && s.q / s.total >= 0.6).map(([id]) => id));

  // 1. question starts
  const starts: number[] = [];
  let expected = 1;
  let lastTyped = 0; // last typed number seen inside the current block
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.text && !(l.num && stemIds.has(l.num))) continue;
    const qn = l.text.match(QNUM_PREFIX);
    let isStart = false;
    if (process.env.DEBUG_QN && qn) console.log("QN", l.p, qn[1], "expected", expected, "lastTyped", lastTyped, JSON.stringify(l.text.slice(0, 40)));
    // typed question number: the expected one, or a little ahead (resync after a missed question)
    const qnOk = qn && +qn[1] >= expected && +qn[1] <= expected + 10 && (+qn[1] === expected || endsQ(l.text) || l.len > 25);
    if (qnOk && !(+qn![1] === lastTyped + 1 && lastTyped >= 1 && !endsQ(l.text))) isStart = true;
    else if (l.num && stemIds.has(l.num)) isStart = true;
    else if (endsQ(l.text) && !hasPrefix(l.text) && l.len > 12) {
      // a "?" line only starts a new question if the current one already has an option run
      const since = lines.slice((starts.at(-1) ?? -1) + 1, i).filter((x) => x.text);
      const optLike = since.filter((x) => hasPrefix(x.text) || (x.num && !stemIds.has(x.num))).length;
      isStart = !starts.length || optLike >= 3;
    }
    if (isStart) {
      starts.push(i);
      if (qnOk) expected = +qn![1] + 1;
      lastTyped = 0;
    } else if (qn) lastTyped = +qn[1];
    else {
      const d = l.text.match(DIGIT_PREFIX);
      if (d) lastTyped = +d[1];
    }
  }

  if (process.env.DEBUG_STARTS) for (const s of starts) console.log("START", lines[s].p, lines[s].text.slice(0, 60));
  // blocks; merge blocks that can't hold options into the next one
  type Block = { s: number; e: number };
  let blocks: Block[] = starts.map((s, k) => ({ s, e: starts[k + 1] ?? lines.length }));
  const merged: Block[] = [];
  for (const b of blocks) {
    const prev = merged.at(-1);
    const prevBody = prev ? lines.slice(prev.s + 1, prev.e).filter((l) => l.text).length : 99;
    if (prev && prevBody < 2) prev.e = b.e;
    else merged.push({ ...b });
  }
  blocks = merged;

  const qs: Q[] = [];
  for (const b of blocks) {
    let bl = lines.slice(b.s, b.e);
    const flags: string[] = [];
    // cut at the first answer-key / reference marker; read an explicit "תשובה N"
    let keyAnswer: number | null = null;
    const cut = bl.findIndex((l, k) => k > 0 && MARKER.test(l.text));
    if (cut > 0) {
      for (const l of bl.slice(cut)) {
        const m = l.text.match(ANSWER_KEY);
        if (m && keyAnswer === null) keyAnswer = "1234".includes(m[1]) ? +m[1] - 1 : "אבגד".includes(m[1]) ? "אבגד".indexOf(m[1]) : "abcd".indexOf(m[1].toLowerCase());
      }
      bl = bl.slice(0, cut);
    }
    // 2. options
    let optStartIdx: number[] = [];
    const body = bl.map((l, k) => ({ l, k })).slice(1);
    const prefixed = body.filter(({ l }) => l.text && hasPrefix(l.text));
    // last sequence starting at א/1/A
    for (let j = prefixed.length - 1; j >= 0; j--) {
      const t = prefixed[j].l.text;
      if (/^\s*[אAa1]\s*[.)\-–]/.test(t)) {
        optStartIdx = prefixed.slice(j).map((x) => x.k);
        break;
      }
    }
    // also accept "ב בדרך…" (letter without dot) when it is the next letter in sequence,
    // and a lone Word-list line right after the 3rd typed option (4th option lost its typed prefix)
    if (optStartIdx.length >= 2 && optStartIdx.length < 4) {
      const seq = "אבגד";
      const out: number[] = [];
      for (let k = optStartIdx[0]; k < bl.length && out.length < 4; k++) {
        const t = bl[k].text;
        if (!t) continue;
        const bare = t.match(/^\s*([בגד])\s+\S/);
        if (optStartIdx.includes(k) || (bare && seq.indexOf(bare[1]) === out.length) || (out.length === 3 && bl[k].num && k === bl.length - 1)) out.push(k);
      }
      if (out.length > optStartIdx.length) optStartIdx = out;
    }
    let optLines: { text: string; images: string[]; cov: Map<string, number>; len: number }[] = [];
    let firstOpt: number;
    let junkAfter: number | undefined;
    if (optStartIdx.length >= 3) {
      firstOpt = optStartIdx[0];
      for (let k = firstOpt; k < bl.length; k++) {
        const l = bl[k];
        if (optStartIdx.includes(k)) optLines.push({ text: l.text.replace(LETTER_PREFIX, "").replace(DIGIT_PREFIX, "").replace(/^\s*[בגד]\s+(?=\S)/, ""), images: [...l.images], cov: new Map(l.cov), len: l.len });
        else {
          const cur = optLines.at(-1)!;
          cur.images.push(...l.images);
          if (junkAfter !== undefined && optLines.length === optStartIdx.length) continue; // explanation after the last option
          const wrapped = !PDF || (bl[k - 1] && bl[k - 1].text.length >= wrapWidth);
          if (l.text && !wrapped) {
            junkAfter ??= k;
            continue;
          }
          if (l.text) {
            cur.text += " " + l.text;
            cur.len += l.len;
            for (const [k2, v] of l.cov) cur.cov.set(k2, (cur.cov.get(k2) ?? 0) + v);
          }
        }
      }
    } else {
      // trailing run of non-image lines (sharing the last line's list id when present)
      const nonImg = bl.map((l, k) => ({ l, k })).filter(({ l, k }) => k > 0 && !imageOnly(l) && l.text);
      // unnumbered text after the last numbered run of >=3 (explanations, excerpts) is junk:
      // cut the block there (images right after the run are kept)
      {
        const numbered = nonImg.filter(({ l }) => l.num);
        const lastNum = numbered.at(-1);
        if (lastNum && numbered.filter(({ l }) => l.num === lastNum.l.num).length >= 3) {
          const junk = nonImg.find(({ k, l }) => k > lastNum.k && !l.num);
          if (junk && !nonImg.some(({ k, l }) => k > junk.k && l.num)) {
            bl = bl.slice(0, junk.k);
            nonImg.splice(nonImg.indexOf(junk));
          }
        }
      }
      const last = nonImg.at(-1);
      let run = nonImg;
      // unnumbered text lines inside a numbered option run are wrapped continuations
      const cont = new Set<number>();
      if (last?.l.num) {
        const id = last.l.num; // list id + level
        const tail: typeof nonImg = [];
        for (let j = nonImg.length - 1; j >= 0; j--) {
          const x = nonImg[j];
          if (x.l.num === id) tail.unshift(x);
          else if (!x.l.num && j > 0 && nonImg[j - 1].l.num === id && tail.length) {
            tail.unshift(x);
            cont.add(x.k);
          } else break;
        }
        if (tail.length - cont.size >= 3) run = tail;
        else {
          run = nonImg.slice(-4);
          cont.clear();
        }
      } else run = nonImg.slice(-4);
      firstOpt = run[0]?.k ?? bl.length;
      optLines = [];
      for (let j = 0; j < run.length; j++) {
        const { l, k } = run[j];
        const imgs = [...l.images];
        const until = run[j + 1]?.k ?? bl.length;
        for (let z = k + 1; z < until; z++) if (imageOnly(bl[z])) imgs.push(...bl[z].images);
        if (cont.has(k) && optLines.length) {
          const cur = optLines.at(-1)!;
          cur.text += " " + l.text;
          cur.len += l.len;
          cur.images.push(...imgs);
          for (const [k2, v] of l.cov) cur.cov.set(k2, (cur.cov.get(k2) ?? 0) + v);
        } else optLines.push({ text: l.text, images: imgs, cov: new Map(l.cov), len: l.len });
      }
      if (optLines.length > 5) {
        optLines = optLines.slice(-4);
        firstOpt = bl.length; // recomputed below from the kept options
        firstOpt = run.filter(({ k }) => !cont.has(k)).at(-4)!.k;
      }
    }
    if (optLines.length !== 4) flags.push(`options=${optLines.length}`);

    const stemPart = bl.slice(0, firstOpt);
    let stem = stemPart.map((l) => l.text).filter(Boolean).join("\n").replace(QNUM_PREFIX, "").trim();
    if (stemPart.filter((l) => l.text).length > 6) flags.push(`long-stem(${stemPart.length})`);
    if (!stem) flags.push("empty-stem");
    const images = stemPart.flatMap((l) => l.images);
    // images only after the last option = the question's figure placed below the options
    if (optLines.length && optLines.slice(0, -1).every((o) => !o.images.length) && optLines.at(-1)!.images.length) {
      images.push(...optLines.at(-1)!.images);
      optLines.at(-1)!.images = [];
    }
    const optionImages = optLines.some((o) => o.images.length) ? optLines.map((o) => o.images) : null;
    if (optionImages) flags.push("image-in-options");

    // 3. answer: a mark type carried (>=50% of chars) by exactly one option
    let answer: Q["answer"] = null;
    const types = new Set(optLines.flatMap((o) => [...o.cov.keys()]));
    const pref = (t: string) => (t.startsWith("hl") ? 0 : t.startsWith("shd") ? 1 : t.startsWith("c:") ? 2 : 3);
    const candidates: { t: string; idx: number }[] = [];
    for (const t of types) {
      const frac = optLines.map((o) => (o.len ? (o.cov.get(t) ?? 0) / o.len : 0));
      const strong = frac.map((f, i) => [f, i] as const).filter(([f]) => f >= 0.5);
      const weakOthers = frac.every((f, i) => strong.some(([, j]) => j === i) || f < 0.2);
      if (strong.length === 1 && weakOthers) candidates.push({ t, idx: strong[0][1] });
    }
    candidates.sort((a, b2) => pref(a.t) - pref(b2.t));
    // colour-type marks (highlight/shading/font colour) beat bold, which is often plain emphasis
    const colour = candidates.filter((c) => pref(c.t) < 3);
    const decisive = colour.length ? colour : candidates;
    const picks = new Set(decisive.map((c) => c.idx));
    let markIdx: number | null = decisive.length ? decisive[0].idx : null;
    if (picks.size > 1) flags.push(`conflicting-marks(${decisive.map((c) => c.t + "→" + (LETTERS[c.idx] ?? c.idx)).join(" ")})`);
    if (keyAnswer !== null && keyAnswer >= 0) {
      if (markIdx !== null && markIdx !== keyAnswer) flags.push(`key(${LETTERS[keyAnswer]})-vs-mark(${LETTERS[markIdx] ?? markIdx})`);
      markIdx = keyAnswer; // the written answer key wins
    }
    if (markIdx === null) flags.push("no-answer-mark");
    else answer = markIdx < 4 ? LETTERS[markIdx] : null;

    const qnum = bl[0].text.match(QNUM_PREFIX)?.[1];
    qs.push({ n: qs.length + 1, qnum: qnum ? +qnum : undefined, stem: stripBrackets(stem), options: optLines.map((o) => stripBrackets(o.text.trim())), answer, images, optionImages, flags, p: bl[0].p });
  }

  await writeFile(path.join(dir, "parsed.json"), JSON.stringify(qs, null, 1), "utf8");
  const flagged = qs.filter((q) => q.flags.length);
  console.log(
    `questions: ${qs.length}  answered: ${qs.filter((q) => q.answer).length}  flagged: ${flagged.length}  withImages: ${qs.filter((q) => q.images.length || q.optionImages).length}  preamble: ${starts[0] ?? 0} lines`,
  );
  for (const q of flagged) console.log(`#${q.n} [p${q.p}] ${q.flags.join("; ")} :: ${q.stem.slice(0, 70).replace(/\n/g, " | ")}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
