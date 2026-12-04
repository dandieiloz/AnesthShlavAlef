/**
 * Heuristic: does a question stem refer to a figure (graph, ECG, image,
 * diagram) that should be attached to it? Used to find questions imported
 * without their image (scripts/flag-missing-images.ts). Deliberately broad:
 * an admin reviews every hit, and "no image needed" is remembered
 * (Question.imageNotNeeded). Answer generation adds hits the regex misses
 * (the model's figureMissing field).
 */
const FIGURE_REF = new RegExp(
  [
    "תרשים",
    "איור",
    "בתמונה",
    "התמונה",
    "תמונה (?:הבאה|המצורפת|שלהלן|שלפניכם|[A-Dא-ד](?![\u0590-\u05FF]))",
    "הגרף",
    "בגרף",
    "גרף (?:הבא|המצורף|שלפניכם)",
    "העקומה",
    "עקומ(?:ה|ות) [A-Dא-ד](?![\u0590-\u05FF])",
    "עקומת[^.?!]{0,25}(?:שלפניכם|הבאה|המצורפת|שלהלן)",
    "מסומ[נן]", // מסומן / מסומנת / המסומנים
    "בצילום",
    "החץ",
    "החצים",
    "מצורפ", // מצורפת / המצורף
    "להלן (?:ה)?(?:ECG|EKG|אק\"ג|קפנוגר|גרף|עקומ|TEG|ROTEM)",
    "\\bfigure\\b",
    "\\bthe (?:graph|image|picture|tracing|curve|diagram)\\b",
    "\\bshown (?:below|above)\\b",
    "\\bfollowing (?:graph|image|figure|tracing|ecg|ekg|capnogram|curve|diagram)\\b",
  ].join("|"),
  "i",
);

/** Idioms that match FIGURE_REF without pointing at a figure. */
const FALSE_FRIENDS = [
  /בתמונה של\s/, // "בתמונה של ספסיס" = clinical picture of
  /התמונה (?:הקלינית|ב-?EEG)/,
  /בצילום חזה/, // chest X-ray as a topic ("how is CRT seen on chest X-ray?")
  /בצילום:/, // finding written out in the stem ("בצילום: הצללה ...")
];

export function stemReferencesFigure(stem: string): boolean {
  if (!FIGURE_REF.test(stem)) return false;
  // Strip the idioms and test again: a stem can hold both an idiom and a
  // real figure reference.
  let rest = stem;
  for (const rx of FALSE_FRIENDS) rest = rest.replace(new RegExp(rx.source, "g"), " ");
  return FIGURE_REF.test(rest);
}
