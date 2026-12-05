import { cn } from "@/lib/utils";
import { textDir } from "@/lib/text-dir";

// Renders a question stem: plain lines keep their line breaks, and runs of
// "- " / "• " lines (given values: vitals, labs, blood gas, vent settings)
// become a real bulleted list. The whole stem takes one base direction from
// textDir() so a line that opens with an English term never flips.

type Block = { kind: "text"; lines: string[] } | { kind: "list"; items: string[] };

const BULLET = /^\s*[-•*]\s+/;

function toBlocks(stem: string): Block[] {
  const blocks: Block[] = [];
  for (const line of stem.replace(/\r\n/g, "\n").split("\n")) {
    const isItem = BULLET.test(line);
    const last = blocks[blocks.length - 1];
    if (isItem) {
      const item = line.replace(BULLET, "");
      if (last?.kind === "list") last.items.push(item);
      else blocks.push({ kind: "list", items: [item] });
    } else if (last?.kind === "text") last.lines.push(line);
    else blocks.push({ kind: "text", lines: [line] });
  }
  return blocks;
}

const NOT_IN_EDITION_TEXT = {
  rtl: {
    title: "שאלה זו אינה מופיעה ב-Miller 10",
    body: "נושא השאלה לא נמצא במהדורה הנוכחית של Miller (כנראה נכתבה למהדורה קודמת). כל התשובות נחשבות נכונות.",
  },
  ltr: {
    title: "This question is not covered in Miller 10",
    body: "Its topic is not in the current Miller edition (likely written for an earlier one). Every answer counts as correct.",
  },
};

/**
 * Shown at the top of the stem of a Question.notInEdition question. Exported for
 * views that render the stem as plain text instead of <QuestionStem>.
 */
export function NotInEditionNotice({ dir }: { dir: "rtl" | "ltr" }) {
  const t = NOT_IN_EDITION_TEXT[dir];
  return (
    <div
      dir={dir}
      role="note"
      className="mb-3 rounded-lg border-2 border-violet-400 bg-violet-50 px-3 py-2 text-start text-sm font-normal leading-snug text-violet-900 dark:border-violet-600 dark:bg-violet-950/40 dark:text-violet-100"
    >
      <div className="font-bold">⚠️ {t.title}</div>
      <div className="mt-0.5">{t.body}</div>
    </div>
  );
}

export function QuestionStem({
  stem,
  className,
  notInEdition = false,
}: {
  stem: string;
  className?: string;
  /** Question.notInEdition: prepend the "not in Miller 10, all answers correct" notice. */
  notInEdition?: boolean;
}) {
  const dir = textDir(stem);
  const blocks = toBlocks(stem);
  return (
    <div dir={dir} className={cn("text-start", className)}>
      {notInEdition && <NotInEditionNotice dir={dir} />}
      {blocks.map((b, i) =>
        b.kind === "list" ? (
          <ul key={i} className="my-1.5 list-disc space-y-0.5 ps-6 marker:text-muted-foreground">
            {b.items.map((item, j) => (
              <li key={j} className="[unicode-bidi:isolate]">
                {item}
              </li>
            ))}
          </ul>
        ) : (
          <p key={i} className="whitespace-pre-line">
            {b.lines.join("\n").trim()}
          </p>
        ),
      )}
    </div>
  );
}
