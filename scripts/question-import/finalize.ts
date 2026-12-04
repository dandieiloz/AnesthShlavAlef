/**
 * parsed.json (+ optional fixes.ts in the work dir) -> final.json + final images.
 *
 * fixes.ts default-exports `(qs: Q[], h: Helpers) => Q[]` for per-exam manual
 * corrections (splitting merged questions, moving images, cleaning stems).
 *
 * Images: the app stores ONE image per question, so when a question has
 * several stem images and/or per-option images they are stacked into a single
 * PNG, with option images labelled א/ב/ג/ד.
 *
 * Usage: npx tsx scripts/question-import/finalize.ts <workDir> "<source string>"
 */
import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";

export type Q = {
  n: number;
  stem: string;
  options: [string, string, string, string];
  answer: "A" | "B" | "C" | "D" | null;
  accepted?: ("A" | "B" | "C" | "D")[]; // additional accepted answers
  images: string[];
  optionImages: string[][] | null;
  flags: string[];
  p: number;
  video?: string; // note describing a needed video
  mediaNote?: string; // note describing a missing image
  drop?: boolean;
};

export type Helpers = {
  find: (stemStart: string) => Q;
  blank: (partial: Partial<Q> & Pick<Q, "stem" | "options" | "answer">) => Q;
};

const HEB = ["א", "ב", "ג", "ד"];
const W = 900;

async function compose(mediaDir: string, stemImgs: string[], optImgs: string[][] | null, out: string) {
  const parts: { buf: Buffer; h: number; w: number; label: string | null }[] = [];
  const add = async (f: string, label: string | null) => {
    const img = sharp(path.join(mediaDir, f)).flatten({ background: "#ffffff" });
    const meta = await img.metadata();
    const w = Math.min(meta.width ?? W, W);
    const buf = await img.resize({ width: w, withoutEnlargement: true }).png().toBuffer();
    const m2 = await sharp(buf).metadata();
    parts.push({ buf, h: m2.height!, w: m2.width!, label });
  };
  for (const f of stemImgs) await add(f, null);
  if (optImgs) for (let k = 0; k < 4; k++) for (const f of optImgs[k]) await add(f, HEB[k]);

  if (parts.length === 1 && !parts[0].label) {
    await writeFile(out, parts[0].buf);
    return;
  }
  const LABEL_H = 44;
  const GAP = 16;
  const width = Math.max(...parts.map((p) => p.w)) + 20;
  let y = 10;
  const comps: sharp.OverlayOptions[] = [];
  for (const p of parts) {
    if (p.label) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${LABEL_H}"><rect x="${width - 56}" y="4" width="46" height="38" rx="8" fill="#e5e7eb"/><text x="${width - 33}" y="33" font-family="Arial" font-size="28" font-weight="bold" text-anchor="middle" fill="#111827">${p.label}</text></svg>`;
      comps.push({ input: Buffer.from(svg), top: y, left: 0 });
      y += LABEL_H;
    }
    comps.push({ input: p.buf, top: y, left: Math.round((width - p.w) / 2) });
    y += p.h + GAP;
  }
  await sharp({ create: { width, height: y, channels: 3, background: "#ffffff" } })
    .composite(comps)
    .png()
    .toFile(out);
}

async function main() {
  const [dir, sourceArg] = process.argv.slice(2);
  // "@key" -> take the source string from .import-work/manifest.json (shell-quoting safe)
  let source = sourceArg;
  if (sourceArg?.startsWith("@")) {
    const manifest = JSON.parse((await readFile(path.join(path.dirname(path.resolve(dir)), "manifest.json"), "utf8")).replace(/^\s+/, "")) as { key: string; source: string }[];
    const e = manifest.find((m) => m.key === sourceArg.slice(1));
    if (!e) throw new Error(`no manifest key ${sourceArg}`);
    source = e.source;
  }
  if (!dir || !source) throw new Error('usage: finalize <workDir> "<source>"');
  let qs: Q[] = JSON.parse(await readFile(path.join(dir, "parsed.json"), "utf8"));
  // hand-written parsed.json (in-session PDF transcription) may omit these
  qs = qs.map((q) => ({ ...q, images: q.images ?? [], optionImages: q.optionImages ?? null, flags: q.flags ?? [], p: q.p ?? 0 }));

  const fixesPath = path.resolve(dir, "fixes.ts");
  const exists = await access(fixesPath).then(() => true, () => false);
  if (exists) {
    const mod = await import(pathToFileURL(fixesPath).href);
    const fn = (mod.default?.default ?? mod.default) as (qs: Q[], h: Helpers) => Q[];
    const h: Helpers = {
      find: (s) => {
        const hits = qs.filter((q) => q.stem.includes(s));
        if (hits.length !== 1) throw new Error(`find("${s}") matched ${hits.length}`);
        return hits[0];
      },
      blank: (p) => ({ n: 0, images: [], optionImages: null, flags: [], p: 0, ...p }),
    };
    qs = fn(qs, h);
  }
  qs = qs.filter((q) => !q.drop);

  const imgDir = path.join(dir, "final-images");
  await mkdir(imgDir, { recursive: true });
  const out = [];
  const problems: string[] = [];
  for (let i = 0; i < qs.length; i++) {
    const q = qs[i];
    const n = i + 1;
    let image: string | null = null;
    if (q.images.length || q.optionImages?.some((o) => o.length)) {
      // vector metafiles (emf/wmf) can't be rasterized here -> ask the user for them
      const all = [...q.images, ...(q.optionImages?.flat() ?? [])];
      const unsupported = all.filter((f) => /\.(emf|wmf|svg)$/i.test(f));
      if (unsupported.length) {
        q.mediaNote = `${q.mediaNote ? q.mediaNote + "; " : ""}needs image (unsupported format in source: ${unsupported.join(", ")})`;
        q.images = q.images.filter((f) => !unsupported.includes(f));
        if (q.optionImages) q.optionImages = q.optionImages.map((o) => o.filter((f) => !unsupported.includes(f)));
      }
    }
    if (q.images.length || q.optionImages?.some((o) => o.length)) {
      image = path.join(imgDir, `q${String(n).padStart(3, "0")}.png`);
      await compose(path.join(dir, "media"), q.images, q.optionImages, image);
    }
    // strip textbook references the exam authors left in stems: "(Page 250, Chapter 9)", "(עמוד 259)"
    q.stem = q.stem
      .split("\n")
      .filter((l) => !/^\s*\(?\s*(page|pages|p\.|chapter|figure|עמוד|עמודים|עמ'|פרק)(?![\w֐-׿])[^)]*\)?\s*$/i.test(l) && !/^\s*[\d,\s\-–]+\s*(עמוד|עמודים|'עמ)\s*:?\s*$/.test(l))
      .join("\n")
      .replace(/\s*\((?:page|pages|chapter|עמוד|עמודים|עמ'|פרק)[^)]*\)\s*$/gim, "")
      .trim();
    // bidi punctuation drift from PDF extraction next to English/number runs
    // a visually-reversed Hebrew line has words that START with final letters (ךםןףץ)
    const unreverse = (line: string) => {
      const words = line.split(/\s+/).filter((w) => /[֐-׿]/.test(w));
      // reversed spellings of very common words (מה, של, על, עם, כי, בין, זה, לפני, אחרי, כאשר, הנכונה, נכון)
      const REV = new Set(["המ", "לש", "לע", "םע", "יכ", "ןיב", "הז", "ינפל", "ירחא", "רשאכ", "הנוכנה", "ןוכנ", "וא", "םא", "ךרד", "לכ"]);
      const bad = words.filter((w) => /^[ךםןףץ]/.test(w) || REV.has(w.replace(/[^֐-׿]/g, ""))).length;
      if (bad < 2 || bad < words.length * 0.2) return line;
      let r = [...line].reverse().join("");
      r = r.replace(/[A-Za-z0-9][A-Za-z0-9 .,:;%/+\-–'’()]*[A-Za-z0-9)%]/g, (m) => [...m].reverse().join(""));
      return r.replace(/[()]/g, (c) => (c === "(" ? ")" : "("));
    };
    const bidi = (s: string) =>
      s
        .split("\n")
        .map(unreverse)
        .join("\n")
        .replace(/\s\.\(([^()]*)\)\s*$/gm, " ($1).") // " .(recall bias)" -> " (recall bias)."
        .replace(/\(\s*\)\s?([A-Za-z][A-Za-z0-9\-' ]*[A-Za-z0-9])/g, "($1)") // "( )dextrans" -> "(dextrans)"
        .replace(/([A-Za-z][A-Za-z0-9\-]*)\(\s*\)/g, "($1)") // "exfoliation( )" -> "(exfoliation)"
        .replace(/\s\.(\d[\d.,%]*)\s*$/gm, " $1.") // "לידוקאין .2%" -> "לידוקאין 2%."
        .replace(/([֐-׿]) ,([A-Za-z0-9][^\s,]*)-(?=\s|$)/g, "$1-$2,") // "וב ,CBF-" -> "וב-CBF,"
        .replace(/([֐-׿]) \.([A-Za-z0-9][^\n]*?)-(?=\s|$)/g, "$1-$2.") // "ב .monitor mode-" -> "ב-monitor mode."
        .replace(/\?([A-Za-z0-9][\w\-+/.()' ]*?)\s*$/gm, "$1?") // "...לשינה ?REM" -> "...לשינה REM?"
        .replace(/(^|\s)\.([A-Za-z0-9][\w\-+/()' ]*?)\s*$/gm, "$1$2.") // "סיבי .C" -> "סיבי C."
        .replace(/(\s),(\d+)(?=\s)/g, "$1$2,") // "בשבוע ,32 מתוכנן" -> "בשבוע 32, מתוכנן"
        .replace(/(^|\s)([בהלמכשו]) ([A-Za-z0-9][^\u0590-\u05FF\n]*?)-(?=\s|$)/gm, "$1$2-$3"); // "ה CSF-" / "ה Medial Temporal Lobe-" -> "ה-…"
    q.stem = bidi(q.stem);
    // leftover typed option prefixes ("ב. …", "2) …")
    q.options = q.options.map((o) => bidi(o).replace(/^\s*[אבגדה1-5]\s*[.)]\s+(?=\S)/, "")) as Q["options"];
    const options = q.options.map((o, k) => (o || (q.optionImages?.[k]?.length ? `ראה תמונה – ${HEB[k]}` : o)).trim()) as Q["options"];
    if (!q.answer) problems.push(`#${n} no answer`);
    if (q.options.length !== 4) problems.push(`#${n} has ${q.options.length} options`);
    if (options.some((o) => !o)) problems.push(`#${n} empty option`);
    if (!q.stem.trim()) problems.push(`#${n} empty stem`);
    out.push({
      n,
      source,
      stem: q.stem.trim(),
      optionA: options[0],
      optionB: options[1],
      optionC: options[2],
      optionD: options[3],
      correctAnswer: q.answer,
      acceptedAnswers: (q.accepted ?? []).filter((a) => a !== q.answer),
      image: image ? path.relative(dir, image) : null,
      mediaNote: q.mediaNote ?? null,
      video: q.video ?? null,
    });
  }
  await writeFile(path.join(dir, "final.json"), JSON.stringify(out, null, 1), "utf8");
  console.log(`final: ${out.length} questions, ${out.filter((q) => q.image).length} with image, ${out.filter((q) => q.mediaNote || q.video).length} need media`);
  for (const p of problems) console.log("  PROBLEM " + p);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
