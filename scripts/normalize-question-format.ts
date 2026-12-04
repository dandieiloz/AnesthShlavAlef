/**
 * Apply the deterministic stem/option clean-up (src/lib/question-format.ts) to
 * every question in the DB.
 *
 *   npx tsx scripts/normalize-question-format.ts            # dry run → report
 *   npx tsx scripts/normalize-question-format.ts --commit   # write (backup first)
 *
 * The report lists every before/after change by rule, then the questions that
 * still need a human (unbalanced parentheses, reversed tokens, …) and the stems
 * that list several given values and are candidates for bulleting.
 * --commit writes a JSON backup of every original value it changes to
 * .import-work/format-backup-<timestamp>.json before touching the DB.
 */
import { PrismaClient } from "@prisma/client";
import { mkdirSync, writeFileSync } from "fs";
import { findManualIssues, isParameterListCandidate, normalizeQuestionText } from "../src/lib/question-format";

const FIELDS = ["stem", "optionA", "optionB", "optionC", "optionD"] as const;
type Field = (typeof FIELDS)[number];

(async () => {
  const commit = process.argv.includes("--commit");
  const db = new PrismaClient();
  const rows = await db.question.findMany({
    select: { id: true, stem: true, optionA: true, optionB: true, optionC: true, optionD: true },
    orderBy: { id: "asc" },
  });

  const updates: { id: number; data: Partial<Record<Field, string>>; before: Partial<Record<Field, string>> }[] = [];
  const byRule: Record<string, string[]> = {};
  const manual: Record<string, number[]> = {};
  const paramCandidates: number[] = [];

  for (const r of rows) {
    const data: Partial<Record<Field, string>> = {};
    const before: Partial<Record<Field, string>> = {};
    for (const f of FIELDS) {
      const res = normalizeQuestionText(r[f], f === "stem" ? "stem" : "option");
      if (res.text !== r[f]) {
        data[f] = res.text;
        before[f] = r[f];
        for (const id of res.rules)
          (byRule[id] ??= []).push(`#${r.id} ${f}\n  - ${r[f].replace(/\n/g, " ⏎ ")}\n  + ${res.text.replace(/\n/g, " ⏎ ")}`);
      }
      for (const id of findManualIssues(res.text)) {
        const list = (manual[id] ??= []);
        if (!list.includes(r.id)) list.push(r.id);
      }
    }
    if (isParameterListCandidate(data.stem ?? r.stem)) paramCandidates.push(r.id);
    if (Object.keys(data).length) updates.push({ id: r.id, data, before });
  }

  mkdirSync(".import-work", { recursive: true });
  const fieldCount = updates.reduce((n, u) => n + Object.keys(u.data).length, 0);
  let report = `Scanned ${rows.length} questions: ${fieldCount} fields in ${updates.length} questions change.\n`;
  for (const [id, list] of Object.entries(byRule)) report += `\n===== ${id} (${list.length})\n${list.join("\n")}\n`;
  report += `\n===== NEEDS MANUAL REVIEW\n`;
  for (const [id, ids] of Object.entries(manual)) report += `${id} (${ids.length}): ${ids.join(", ")}\n`;
  report += `\n===== BULLET CANDIDATES (${paramCandidates.length}): ${paramCandidates.join(", ")}\n`;
  writeFileSync(".import-work/format-report.txt", report);

  console.log(report.split("\n")[0]);
  for (const [id, list] of Object.entries(byRule)) console.log(`  ${id}: ${list.length}`);
  console.log("Needs manual review:", Object.fromEntries(Object.entries(manual).map(([k, v]) => [k, v.length])));
  console.log("Bullet candidates:", paramCandidates.length);
  console.log("Full report: .import-work/format-report.txt");

  if (!commit) {
    console.log("\nDry run — nothing written. Re-run with --commit to apply.");
    await db.$disconnect();
    return;
  }

  const backup = `.import-work/format-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(backup, JSON.stringify(updates.map((u) => ({ id: u.id, before: u.before, after: u.data })), null, 1));
  console.log(`Backup written: ${backup}`);

  let done = 0;
  for (let i = 0; i < updates.length; i += 50) {
    const chunk = updates.slice(i, i + 50);
    await db.$transaction(chunk.map((u) => db.question.update({ where: { id: u.id }, data: u.data })));
    done += chunk.length;
    process.stdout.write(`\rUpdated ${done}/${updates.length}`);
  }
  console.log("\nDone.");
  await db.$disconnect();
})();
