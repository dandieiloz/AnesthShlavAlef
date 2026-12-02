"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bookmark, BookmarkX } from "lucide-react";
import { toggleBookmarkValueAction } from "@/app/(user)/actions";
import { showToast } from "@/lib/toast";
import { cn } from "@/lib/utils";

/**
 * Bookmark toggle on the Saved tab. Removing takes the card off the list at
 * once, with an Undo toast instead of a confirmation.
 */
export function SavedBookmarkButton({
  questionId,
  isBookmarked,
  labels,
}: {
  questionId: number;
  isBookmarked: boolean;
  labels: { remove: string; removeTitle: string; add: string; removed: string; undo: string };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function toggle() {
    startTransition(async () => {
      const { bookmarked } = await toggleBookmarkValueAction(questionId);
      router.refresh();
      if (!bookmarked) {
        showToast({
          title: labels.removed,
          actionLabel: labels.undo,
          onAction: () => {
            void toggleBookmarkValueAction(questionId).then(() => router.refresh());
          },
        });
      }
    });
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={pending}
      title={isBookmarked ? labels.removeTitle : labels.add}
      aria-pressed={isBookmarked}
      className={cn(
        "flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors disabled:opacity-50",
        isBookmarked
          ? "text-amber-500 hover:bg-destructive/10 hover:text-destructive"
          : "text-muted-foreground hover:bg-amber-500/10 hover:text-amber-500",
      )}
    >
      {isBookmarked ? <BookmarkX className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
      {isBookmarked ? labels.remove : labels.add}
    </button>
  );
}
