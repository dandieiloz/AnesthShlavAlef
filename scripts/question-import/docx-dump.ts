/**
 * Dump a .docx into a reading-friendly text file that preserves the signals
 * needed to extract exam questions:
 *   - list numbering (auto-numbered questions/options)      -> {n:<numId>/<lvl>}
 *   - run formatting that typically marks the right answer -> «hl:yellow …», «b …», «u …», «c:FF0000 …»
 *   - embedded images, exported to <outDir>/media/*          -> [IMG <file>]
 *
 * Usage: npx tsx scripts/question-import/docx-dump.ts <in.docx> <outDir>
 */
import JSZip from "jszip";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

async function main() {
  const [inFile, outDir] = process.argv.slice(2);
  if (!inFile || !outDir) throw new Error("usage: docx-dump <in.docx> <outDir>");
  const zip = await JSZip.loadAsync(await readFile(inFile));
  const doc = await zip.file("word/document.xml")!.async("string");
  const relsXml = (await zip.file("word/_rels/document.xml.rels")?.async("string")) ?? "";
  const rels = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship [^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)) rels.set(m[1], m[2]);
  for (const m of relsXml.matchAll(/<Relationship [^>]*Target="([^"]+)"[^>]*Id="([^"]+)"/g)) rels.set(m[2], m[1]);

  await mkdir(path.join(outDir, "media"), { recursive: true });
  const exported = new Set<string>();
  const out: string[] = [];
  let pIdx = 0;

  const body = doc.slice(doc.indexOf("<w:body"));
  for (const pm of body.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
    const p = pm[0];
    pIdx++;
    const num = p.match(/<w:numPr>[\s\S]*?<w:ilvl w:val="(\d+)"\/>[\s\S]*?<w:numId w:val="(\d+)"\/>/);
    const numAlt = num ? null : p.match(/<w:numPr>[\s\S]*?<w:numId w:val="(\d+)"\/>/);
    let line = "";
    for (const rm of p.matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)) {
      const r = rm[0];
      const rPr = r.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] ?? "";
      let text = "";
      for (const t of r.matchAll(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g)) {
        if (t[0] === "<w:tab/>") text += " ";
        else if (t[0] === "<w:br/>") text += " / ";
        else text += decode(t[1]);
      }
      for (const b of r.matchAll(/r:embed="([^"]+)"/g)) {
        const target = rels.get(b[1]);
        if (!target) continue;
        const src = "word/" + target.replace(/^\.?\//, "");
        const name = path.basename(target);
        if (!exported.has(name)) {
          const f = zip.file(src);
          if (f) await writeFile(path.join(outDir, "media", name), await f.async("nodebuffer"));
          exported.add(name);
        }
        text += ` [IMG ${name}] `;
      }
      if (!text) continue;
      const marks: string[] = [];
      const hl = rPr.match(/<w:highlight w:val="([^"]+)"/)?.[1];
      if (hl && hl !== "none" && hl !== "white") marks.push(`hl:${hl}`);
      const shd = rPr.match(/<w:shd [^>]*w:fill="([0-9A-Fa-f]{6})"/)?.[1];
      if (shd && !/^(FFFFFF|auto)$/i.test(shd)) marks.push(`shd:${shd}`);
      const isDark = (hex: string) => [0, 2, 4].every((i) => parseInt(hex.slice(i, i + 2), 16) < 0x50);
      if (/<w:b\/>|<w:b w:val="(1|true)"\/>|<w:bCs\/>/.test(rPr)) marks.push("b");
      if (/<w:u w:val="(?!none)/.test(rPr)) marks.push("u");
      const color = rPr.match(/<w:color w:val="([0-9A-Fa-f]{6})"/)?.[1];
      if (color && !isDark(color)) marks.push(`c:${color}`);
      line += marks.length && text.trim() ? `«${marks.join(",")} ${text}»` : text;
    }
    // merge adjacent identical marks: «b foo»«b bar» -> «b foobar»
    line = line.replace(/«([^ »]+) ([^»]*)»«\1 ([^»]*)»/g, "«$1 $2$3»");
    line = line.replace(/«([^ »]+) ([^»]*)»«\1 ([^»]*)»/g, "«$1 $2$3»");
    if (!line.trim() && !num && !numAlt) continue;
    const tag = num ? ` {n:${num[2]}/${num[1]}}` : numAlt ? ` {n:${numAlt[1]}/0}` : "";
    out.push(`[p${pIdx}]${tag} ${line.trim()}`);
  }
  await writeFile(path.join(outDir, "dump.txt"), out.join("\n"), "utf8");
  console.log(`paragraphs: ${out.length}  images: ${exported.size}  -> ${outDir}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
