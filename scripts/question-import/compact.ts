/**
 * Compact, token-cheap view of a dump.txt for manual (in-session) extraction:
 *   - answer-colour runs wrapped in ★…★ (default colours: yellow + any shd/green)
 *   - runs in --strip-color colours removed, [..] notes removed (--strip-brackets)
 *   - bold shown as nothing (noise), line ids kept short: "<page>.<line>"
 *
 * Usage: npx tsx scripts/question-import/compact.ts <workDir> [--strip-color=cyan] [--strip-brackets] [--from=N] [--to=N]
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
const strip = (arg("strip-color") ?? "").split(",").filter(Boolean);
const brackets = process.argv.includes("--strip-brackets");
// --answer-color=yellow: only these highlight colours are answer marks (others shown plain)
const answerColors = (arg("answer-color") ?? "").split(",").filter(Boolean);

async function main() {
  const dir = process.argv[2];
  const lines = (await readFile(path.join(dir, "dump.txt"), "utf8")).split(/\r?\n/);
  const out: string[] = [];
  for (const l of lines) {
    const m = l.match(/^\[p(\d+)\](?: \{n:[^}]+\})? ?(.*)$/);
    if (!m) continue;
    const p = +m[1];
    let t = m[2].replace(/«([^ »]+) ([^»]*)»/g, (_a, marks: string, s: string) => {
      const ks = marks.split(",");
      if (ks.some((k) => strip.includes(k.split(":")[1]))) return "";
      if (ks.some((k) => (k.startsWith("hl:") || k.startsWith("shd:")) && (!answerColors.length || answerColors.includes(k.split(":")[1])))) return `★${s}★`;
      return s;
    });
    t = t.replace(/★\s*★/g, "");
    if (brackets) t = t.replace(/\[[^\[\]]*\]/g, "").replace(/\][^\[\]]*\[/g, "");
    t = t.replace(/\s+/g, " ").trim();
    if (!t) continue;
    out.push(`${Math.floor(p / 1000)}.${p % 1000} ${t}`);
  }
  const from = Number(arg("from") ?? 0), to = Number(arg("to") ?? out.length);
  const text = out.slice(from, to).join("\n");
  await writeFile(path.join(dir, "compact.txt"), out.join("\n"), "utf8");
  console.log(text);
}
main();
