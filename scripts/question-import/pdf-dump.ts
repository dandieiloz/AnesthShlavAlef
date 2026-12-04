/**
 * Dump a PDF into the same reading-friendly format as docx-dump.ts so that
 * parse-dump.ts works unchanged:
 *   - text rebuilt into visual lines (RTL-aware ordering of pdfjs text runs)
 *   - «b …» for runs in a bold font
 *   - «shd:RRGGBB …» for runs sitting on a coloured filled rectangle
 *     (how Word highlights look once printed to PDF)
 *   - [IMG pP_N.png] for embedded raster images, placed at their position
 *
 * Usage: npx tsx scripts/question-import/pdf-dump.ts <in.pdf> <outDir> [--pages=1-5]
 */
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: M, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// --bold-fonts=f2,f3: PDFs whose bold face is an unnamed embedded font
const BOLD_FONTS = (process.argv.find((a) => a.startsWith("--bold-fonts="))?.split("=")[1] ?? "").split(",").filter(Boolean);
type Rect = { x0: number; y0: number; x1: number; y1: number; color: string };
type Img = { name: string; x0: number; y0: number; x1: number; y1: number };

function toHex(c: unknown): string | null {
  if (typeof c === "string") return c.replace("#", "").toUpperCase();
  // pdfjs passes RGB as a Uint8ClampedArray (0-255); gray/other spaces may be plain arrays of 0-1
  const arr = c && typeof c === "object" ? Array.from(c as ArrayLike<number>) : null;
  if (arr && arr.length >= 3) {
    const bytes = arr.every((v) => v <= 1) && !(c instanceof Uint8ClampedArray);
    return arr.slice(0, 3).map((v) => Math.round(bytes ? v * 255 : v).toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  return null;
}
const colourName = (hex: string) =>
  ({ FFFF00: "hl:yellow", "00FFFF": "hl:cyan", "00FF00": "hl:green", FF00FF: "hl:magenta" } as Record<string, string>)[hex] ?? `shd:${hex}`;
const isPlain = (hex: string) => {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max - min < 25; // white / grey / black
};

async function main() {
  const [inFile, outDir] = process.argv.slice(2);
  const pagesArg = process.argv.find((a) => a.startsWith("--pages="))?.split("=")[1];
  const data = new Uint8Array(await readFile(inFile));
  const doc = await getDocument({ data, disableFontFace: true, useSystemFonts: false, isEvalSupported: false }).promise;
  await mkdir(path.join(outDir, "media"), { recursive: true });
  let [from, to] = [1, doc.numPages];
  if (pagesArg) [from, to] = pagesArg.split("-").map(Number) as [number, number];

  const out: string[] = [];
  let imgCount = 0;
  for (let pn = from; pn <= Math.min(to, doc.numPages); pn++) {
    const page = await doc.getPage(pn);
    const ops = await page.getOperatorList();

    // --- walk operators: coloured filled rectangles + image placements
    const rects: Rect[] = [];
    const imgs: Img[] = [];
    let ctm: M = [1, 0, 0, 1, 0, 0];
    let fill: string | null = null;
    const stack: { ctm: M; fill: string | null }[] = [];
    let pendingBox: number[] | null = null;
    // text colour: position of each showText with the fill colour in effect
    const textColours: { x: number; y: number; color: string }[] = [];
    const fakeBold: { x: number; y: number }[] = []; // text drawn with fill+stroke (render mode 2) = synthetic bold
    let renderMode = 0;
    let tm: M = [1, 0, 0, 1, 0, 0];
    let lm: M = [1, 0, 0, 1, 0, 0];
    let leading = 0;
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i] as unknown[];
      if (fn === OPS.beginText) tm = lm = [1, 0, 0, 1, 0, 0];
      else if (fn === OPS.setTextMatrix) tm = lm = (Array.from(args as unknown as number[]).length === 6 ? Array.from(args as unknown as number[]) : Array.from(args[0] as number[])) as M;
      else if (fn === OPS.moveText || fn === OPS.setLeadingMoveText) {
        const [tx, ty] = args as number[];
        if (fn === OPS.setLeadingMoveText) leading = -ty;
        tm = lm = mul(lm, [1, 0, 0, 1, tx, ty]);
      } else if (fn === OPS.setLeading) leading = args[0] as number;
      else if (fn === OPS.setTextRenderingMode) renderMode = args[0] as number;
      else if (fn === OPS.nextLine || fn === OPS.nextLineShowText || fn === OPS.nextLineSetSpacingShowText) tm = lm = mul(lm, [1, 0, 0, 1, 0, -leading]);
      if (fn === OPS.showText || fn === OPS.showSpacedText || fn === OPS.nextLineShowText || fn === OPS.nextLineSetSpacingShowText) {
        const m = mul(ctm, tm);
        if (fill && !isPlain(fill)) textColours.push({ x: m[4], y: m[5], color: fill });
        if (renderMode === 2 || renderMode === 6) fakeBold.push({ x: m[4], y: m[5] });
      }
      if (fn === OPS.save) stack.push({ ctm, fill });
      else if (fn === OPS.restore) ({ ctm, fill } = stack.pop() ?? { ctm, fill });
      else if (fn === OPS.transform) ctm = mul(ctm, args as unknown as M);
      else if (fn === OPS.setFillRGBColor) fill = toHex(args);
      else if (fn === OPS.setFillColor || fn === OPS.setFillColorN) fill = toHex(args.length >= 3 ? args : args[0]);
      else if (fn === OPS.setFillGray) fill = toHex([args[0], args[0], args[0]]);
      else if (fn === OPS.constructPath) {
        const minMax = args[2] as number[] | undefined;
        if (minMax && minMax.length === 4) {
          const [ax, ay] = apply(ctm, minMax[0], minMax[1]);
          const [bx, by] = apply(ctm, minMax[2], minMax[3]);
          pendingBox = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
        }
      } else if (fn === OPS.fill || fn === OPS.eoFill || fn === OPS.fillStroke || fn === OPS.eoFillStroke) {
        if (pendingBox && fill && !isPlain(fill)) {
          const [x0, y0, x1, y1] = pendingBox;
          if (y1 - y0 < 40 && y1 - y0 > 3 && x1 - x0 > 4) rects.push({ x0, y0, x1, y1, color: fill });
        }
        pendingBox = null;
      } else if (fn === OPS.endPath) pendingBox = null;
      else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
        const [x0, y0] = apply(ctm, 0, 0);
        const [x1, y1] = apply(ctm, 1, 1);
        const box = { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
        if (box.x1 - box.x0 < 30 || box.y1 - box.y0 < 30) continue; // bullets, logos
        // A named type: `typeof obj` inside the try would be the narrowed `null`.
        type PdfImage = { width: number; height: number; kind?: number; data?: Uint8ClampedArray; bitmap?: unknown };
        let obj: PdfImage | null = null;
        try {
          obj = fn === OPS.paintImageXObject ? (page.objs.get(args[0] as string) as PdfImage | null) : (args[0] as PdfImage | null);
        } catch {
          obj = null;
        }
        if (!obj?.data) continue;
        const channels = obj.kind === 3 ? 4 : obj.kind === 2 ? 3 : 0;
        if (!channels) continue;
        const name = `p${pn}_${++imgCount}.png`;
        await sharp(Buffer.from(obj.data), { raw: { width: obj.width, height: obj.height, channels } }).png().toFile(path.join(outDir, "media", name));
        imgs.push({ name, ...box });
      }
    }

    // --- text runs -> lines
    const tc = await page.getTextContent();
    type Run = { s: string; x: number; y: number; w: number; h: number; dir: string; bold: boolean; color: string | null; fg: string | null };
    const runs: Run[] = [];
    for (const it of tc.items as { str: string; dir: string; transform: number[]; width: number; height: number; fontName: string }[]) {
      if (!it.str) continue;
      let fontName = "";
      try {
        fontName = (page.commonObjs.get(it.fontName) as { name?: string })?.name ?? "";
      } catch {
        /* font not loaded */
      }
      const x = it.transform[4], y = it.transform[5], w = it.width, h = it.height || Math.abs(it.transform[3]);
      const cx = x + w / 2, cy = y + h * 0.35;
      const hit = rects.find((r) => cx >= r.x0 && cx <= r.x1 && cy >= r.y0 && cy <= r.y1);
      // coloured glyphs: a showText of non-plain colour starting inside this run on the same baseline
      const fb = fakeBold.some((t) => Math.abs(t.y - y) <= 2 && t.x >= x - 2 && t.x <= x + Math.max(w, 2));
      const tcol = textColours.find((t) => Math.abs(t.y - y) <= 2 && t.x >= x - 2 && t.x <= x + Math.max(w, 2));
      runs.push({ s: it.str, x, y, w, h, dir: it.dir, bold: fb || BOLD_FONTS.includes(it.fontName.replace(/^g_d\d+_/, "")) || /bold|black|heavy|,B\b/i.test(fontName), color: hit?.color ?? null, fg: tcol?.color ?? null });
    }
    runs.sort((a, b) => b.y - a.y);
    const lines: Run[][] = [];
    for (const r of runs) {
      const line = lines.find((l) => Math.abs(l[0].y - r.y) <= Math.max(2, r.h * 0.35));
      if (line) line.push(r);
      else lines.push([r]);
    }
    type Out = { y: number; text: string };
    const pageOut: Out[] = [];
    for (const l of lines) {
      const rtl = l.filter((r) => r.dir === "rtl").reduce((a, r) => a + r.s.length, 0) >= l.filter((r) => r.dir === "ltr").reduce((a, r) => a + r.s.length, 0);
      l.sort((a, b) => (rtl ? b.x - a.x : a.x - b.x));
      if (rtl) {
        // inside an RTL line, a run of consecutive LTR items (English words, numbers) reads left-to-right
        const isLtr = (r: Run) => r.dir === "ltr" && !/[֐-׿]/.test(r.s);
        for (let i = 0; i < l.length; ) {
          if (!isLtr(l[i])) {
            i++;
            continue;
          }
          let j = i;
          while (j + 1 < l.length && isLtr(l[j + 1])) j++;
          if (j > i) l.splice(i, j - i + 1, ...l.slice(i, j + 1).reverse());
          i = j + 1;
        }
      }
      let text = "";
      let prev: Run | null = null;
      for (const r of l) {
        const gap = prev ? (rtl ? prev.x - (r.x + r.w) : r.x - (prev.x + prev.w)) : 0;
        if (prev && gap > 1.5 && !text.endsWith(" ") && !r.s.startsWith(" ")) text += " ";
        const marks = [r.bold ? "b" : null, r.color ? colourName(r.color) : null, r.fg ? `c:${r.fg}` : null].filter(Boolean);
        text += marks.length && r.s.trim() ? `«${marks.join(",")} ${r.s}»` : r.s;
        prev = r;
      }
      // mirrored brackets from RTL extraction: ")Hz(" -> "(Hz)"
      if (rtl) text = text.replace(/\)([^()]*)\(/g, "($1)");
      text = text.replace(/«([^ »]+) ([^»]*)»(\s*)«\1 ([^»]*)»/g, "«$1 $2$3$4»").replace(/«([^ »]+) ([^»]*)»(\s*)«\1 ([^»]*)»/g, "«$1 $2$3$4»");
      if (text.trim()) pageOut.push({ y: l[0].y, text: text.trim() });
    }
    for (const im of imgs) pageOut.push({ y: im.y1, text: `[IMG ${im.name}]` });
    pageOut.sort((a, b) => b.y - a.y);
    pageOut.forEach((o, k) => out.push(`[p${pn * 1000 + k}] ${o.text}`));
    page.cleanup();
  }
  await writeFile(path.join(outDir, "dump.txt"), out.join("\n"), "utf8");
  console.log(`pages: ${doc.numPages}  lines: ${out.length}  images: ${imgCount}  -> ${outDir}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
