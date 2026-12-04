import { readFileSync, writeFileSync } from "node:fs";
const [file, ...ns] = process.argv.slice(2);
const d = JSON.parse(readFileSync(file, "utf8").replace(/^\s+/, ""));
const arr = Array.isArray(d) ? d : [d];
for (const n of ns.map(Number)) if (!arr.some((x: any) => x.n === n)) arr.push({ n, kind: "manual", score: 0, against: "manual near-duplicate" });
writeFileSync(file, JSON.stringify(arr, null, 1));
console.log(`dupes now ${arr.length}`);
