// Deterministic clean-up of question stems / options imported from PDF & Word.
//
// Text extracted from RTL PDFs often comes out partly in *visual* order, which
// leaves tell-tale artefacts: mirrored parentheses ")term(", a trailing period
// that ends up at the start of an option (". Child–Pugh A"), "?" detached from
// the word before it, Hebrew prefixes glued to an English term ("בATN"), a
// final letter split off its word ("החומרי ם"), padded parentheses "( x )".
//
// Every rule here is conservative: when a line cannot be fixed with certainty
// it is left alone and reported by findManualIssues() for a human pass.

export type FieldKind = "stem" | "option";

const HEB = "֐-׿";
const FINALS = "ךםןףץ";

function parenDepth(line: string): { end: number; wentNegative: boolean } {
  let d = 0;
  let neg = false;
  for (const ch of line) {
    if (ch === "(") d++;
    else if (ch === ")") {
      d--;
      if (d < 0) neg = true;
    }
  }
  return { end: d, wentNegative: neg };
}

function swapParens(line: string): string {
  return line.replace(/[()]/g, (c) => (c === "(" ? ")" : "("));
}

/** ")cirrhosis(" → "(cirrhosis)" when swapping makes the whole line well-formed. */
function fixMirroredParens(line: string): string {
  const { wentNegative } = parenDepth(line);
  if (!wentNegative) return line;
  const swapped = swapParens(line);
  const s = parenDepth(swapped);
  return s.end === 0 && !s.wentNegative ? swapped : line;
}

// Hebrew prefix letters that attach to the following word. Two-letter combos
// limited to ones that are not themselves common standalone words.
const PREFIX = "(?:[ובהלמכש]|ו[בהלמכש]|ש[בהלמ]|כש|וכש)";

// Spaced-dash form excludes ש-combos: "של - 5" is a real word, not a prefix.
const SPACED_PREFIX = "(?:[ובהלמכ]|ו[בהלמכ])";

const LINE_RULES: { id: string; apply: (line: string, kind: FieldKind) => string }[] = [
  { id: "mirrored-parens", apply: (l) => fixMirroredParens(l) },
  // "( compliance )" → "(compliance)"
  { id: "padded-parens", apply: (l) => l.replace(/\(\s+/g, "(").replace(/\s+\)/g, ")") },
  // option that starts with the period that belonged at its end
  { id: "leading-period", apply: (l, k) => (k === "option" ? l.replace(/^\s*[.,]\s+(?=\S)/, "") : l) },
  // "חמורה ?" → "חמורה?", "ברקע ," → "ברקע,"
  { id: "space-before-punct", apply: (l) => l.replace(/(\S) +([?,.:;!])(?=\s|$)/g, "$1$2") },
  // "אלטו,בוליביה" → "אלטו, בוליביה" (letters only: keeps 1,000 and ratios like דם:גז)
  { id: "space-after-comma", apply: (l) => l.replace(new RegExp(`([${HEB}A-Za-z]),([${HEB}A-Za-z])`, "g"), "$1, $2") },
  // Hebrew prefix glued to Latin: "בATN" → "ב-ATN", "לco2" → "ל-co2"
  {
    id: "prefix-hyphen",
    apply: (l) => l.replace(new RegExp(`(^|[\\s(])(${PREFIX})(?=[A-Za-z])`, "g"), "$1$2-"),
  },
  // "ה- shunt" / "ו - Paracetamol" / "ו – Labetalol" → "ה-shunt"
  {
    id: "prefix-hyphen-space",
    apply: (l) => l.replace(new RegExp(`(^|[\\s(])(${SPACED_PREFIX})\\s*[-–]\\s+(?=[A-Za-z0-9])`, "g"), "$1$2-"),
  },
  // lone prefix letter before an English term: "ב diagnostic mode" → "ב-diagnostic mode"
  {
    id: "prefix-hyphen-lone",
    apply: (l) => l.replace(/(^|[\s(])([ובהלמכ]) (?=[A-Za-z])/g, "$1$2-"),
  },
  // "החומרי ם" → "החומרים" (a final letter is never a word on its own)
  {
    id: "split-final-letter",
    apply: (l) => l.replace(new RegExp(`([${HEB}]) ([${FINALS}])(?=[\\s.,?:;)]|$)`, "g"), "$1$2"),
  },
  // "Ph 7.38" / "PH-7.63" → "pH 7.38"
  { id: "ph-case", apply: (l) => l.replace(/\b(?:Ph|PH)(?=\s*[-–=:]?\s*\d)/g, "pH") },
  // collapse runs of spaces; trim line ends
  { id: "spaces", apply: (l) => l.replace(/(\S) {2,}(?=\S)/g, "$1 ").replace(/[ \t]+$/, "").replace(/^[ \t]+(?=[^-•*\s])/, "") },
];

export interface NormalizeResult {
  text: string;
  rules: string[];
}

export function normalizeQuestionText(text: string, kind: FieldKind): NormalizeResult {
  const hit = new Set<string>();
  const lines = text.replace(/\r\n/g, "\n").split("\n").map((line) => {
    let out = line;
    for (const r of LINE_RULES) {
      const next = r.apply(out, kind);
      if (next !== out) hit.add(r.id);
      out = next;
    }
    return out;
  });
  let joined = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (joined !== text && hit.size === 0) hit.add("trim");
  if (joined.length === 0) joined = text; // never blank a field
  return { text: joined, rules: [...hit] };
}

// --- Issues needing a human -------------------------------------------------

const MANUAL_CHECKS: { id: string; test: (line: string) => boolean }[] = [
  { id: "unbalanced-parens", test: (l) => { const d = parenDepth(l); return d.end !== 0 || d.wentNegative; } },
  // words starting with a final letter → word written backwards
  { id: "reversed-hebrew", test: (l) => l.split(/\s+/).filter((w) => new RegExp(`^[${FINALS}][${HEB}]`).test(w)).length >= 1 },
  // "2PaCO", "1L", "mmHg35": digits on the wrong side of a token
  { id: "reversed-token", test: (l) => /(^|\s)\d+[A-Z][A-Za-z]*\d*(?=[\s,.)]|$)/.test(l) || /\b(?:mmHg|mEq|mg|ml|mL)\d/.test(l) },
  // "כ4000-", "ה17-": number with its hyphen on the wrong side
  { id: "reversed-hyphen-number", test: (l) => new RegExp(`[${HEB}]\\d+-(?=\\s|$)`).test(l) },
  // "?" or "." stranded at the start of a stem line, or a question number ".97"
  { id: "leading-punct", test: (l) => /^\s*[?.:,;]/.test(l) || /^\s*\.?\d{1,3}\.?(?=[א-ת])/.test(l) },
  // "ל?HIT"
  { id: "inner-question-mark", test: (l) => new RegExp(`[${HEB}]\\?[A-Za-z${HEB}]`).test(l) },
];

export function findManualIssues(text: string): string[] {
  const hit = new Set<string>();
  for (const line of text.split("\n"))
    for (const c of MANUAL_CHECKS) if (c.test(line)) hit.add(c.id);
  return [...hit];
}

/**
 * A stem that lists several measured values inline (vitals, labs, blood gas,
 * ventilator settings) and is not yet bulleted — a candidate for rewriting as
 * "- name: value" lines.
 */
export function isParameterListCandidate(stem: string): boolean {
  if (/^\s*[-•]\s/m.test(stem)) return false;
  const values = stem.match(/(?:[A-Za-z][A-Za-z0-9₂₃⁺⁻+-]*|[א-ת"״'׳]+)\s*(?:[-–=:]\s*)?\d+(?:[.,/]\d+)?/g) ?? [];
  return values.length >= 4;
}

type QuestionFields = { stem: string; optionA: string; optionB: string; optionC: string; optionD: string };

/** Apply normalizeQuestionText to a stem and its four options (used on every save/import). */
export function normalizeQuestionFields<T extends QuestionFields>(q: T): T {
  return {
    ...q,
    stem: normalizeQuestionText(q.stem, "stem").text,
    optionA: normalizeQuestionText(q.optionA, "option").text,
    optionB: normalizeQuestionText(q.optionB, "option").text,
    optionC: normalizeQuestionText(q.optionC, "option").text,
    optionD: normalizeQuestionText(q.optionD, "option").text,
  };
}
