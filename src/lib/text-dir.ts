// Base direction for a block of question/answer text.
//
// `dir="auto"` / `unicode-bidi: plaintext` take the direction from the FIRST
// strong character, so a Hebrew sentence that opens with an English term
// ("MAC עולה עם…", "ST segment depression והיפוך…") is laid out LTR and the
// whole line visually flips. Content in this app is Hebrew with embedded
// English terms, so any Hebrew letter means the line is RTL.
const HEBREW = /[\u0590-\u05FF]/;
const LATIN = /[A-Za-z]/;

export function textDir(
  text: string | null | undefined,
  fallback: "rtl" | "ltr" = "rtl",
): "rtl" | "ltr" {
  if (!text) return fallback;
  if (HEBREW.test(text)) return "rtl";
  return LATIN.test(text) ? "ltr" : fallback;
}
