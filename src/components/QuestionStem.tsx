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

export function QuestionStem({ stem, className }: { stem: string; className?: string }) {
  const dir = textDir(stem);
  const blocks = toBlocks(stem);
  return (
    <div dir={dir} className={cn("text-start", className)}>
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
