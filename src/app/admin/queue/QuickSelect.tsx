"use client";
import { useRef, useState, useCallback } from "react";

// ─── Multi-select state with shift-click range selection ────────────────────

export function useMultiSelect<T>(
  items: T[],
  getId: (t: T) => number,
  isSelectable: (t: T) => boolean = () => true,
) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const lastIdRef = useRef<number | null>(null);

  /** Toggle one id. With shift held, applies the same state to the whole range since the last click. */
  const toggle = useCallback(
    (id: number, shiftKey = false) => {
      setSelected((prev) => {
        const next = new Set(prev);
        const turnOn = !prev.has(id);
        const lastId = lastIdRef.current;
        if (shiftKey && lastId !== null && lastId !== id) {
          const a = items.findIndex((t) => getId(t) === lastId);
          const b = items.findIndex((t) => getId(t) === id);
          if (a !== -1 && b !== -1) {
            const [lo, hi] = a < b ? [a, b] : [b, a];
            for (let i = lo; i <= hi; i++) {
              const it = items[i];
              if (!isSelectable(it)) continue;
              if (turnOn) next.add(getId(it));
              else next.delete(getId(it));
            }
            return next;
          }
        }
        if (turnOn) next.add(id);
        else next.delete(id);
        return next;
      });
      lastIdRef.current = id;
    },
    [items, getId, isSelectable],
  );

  const setMany = useCallback((ids: number[], on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const clear = useCallback(() => setSelected(new Set()), []);

  return { selected, setSelected, toggle, setMany, clear };
}

/** Extract shiftKey from a checkbox onChange event (React fires it from the click). */
export function shiftOf(e: React.ChangeEvent<HTMLInputElement>): boolean {
  return (e.nativeEvent as MouseEvent).shiftKey === true;
}

// ─── Grouping helpers ───────────────────────────────────────────────────────

export type SelectGroup = { key: string; label: string; ids: number[] };
export type Grouping = { label: string; groups: SelectGroup[] };

export function groupItems<T>(
  items: T[],
  getId: (t: T) => number,
  keyOf: (t: T) => string,
  labelOf: (t: T) => string = keyOf,
): SelectGroup[] {
  const map = new Map<string, SelectGroup>();
  for (const it of items) {
    const key = keyOf(it);
    let g = map.get(key);
    if (!g) {
      g = { key, label: labelOf(it), ids: [] };
      map.set(key, g);
    }
    g.ids.push(getId(it));
  }
  return [...map.values()].sort((a, b) =>
    a.label.localeCompare(b.label, "he", { numeric: true }),
  );
}

/** Standard groupings for question-ish rows: by source and by chapter. */
export function sourceChapterGroupings<
  T extends { source: string | null; chapterNumber: number; chapterTitle: string },
>(items: T[], getId: (t: T) => number): Grouping[] {
  return [
    {
      label: "מקור",
      groups: groupItems(items, getId, (t) => t.source ?? "", (t) => t.source ?? "(ללא מקור)"),
    },
    {
      label: "פרק",
      groups: groupItems(
        items,
        getId,
        (t) => String(t.chapterNumber),
        (t) => `${t.chapterNumber} · ${t.chapterTitle}`,
      ),
    },
  ];
}

// ─── Toolbar ────────────────────────────────────────────────────────────────

export function QuickSelectBar({
  groupings,
  selected,
  allIds,
  onSetMany,
  onClear,
}: {
  groupings: Grouping[];
  selected: Set<number>;
  /** All selectable ids in this list. */
  allIds: number[];
  onSetMany: (ids: number[], on: boolean) => void;
  onClear: () => void;
}) {
  const selectedCount = allIds.filter((id) => selected.has(id)).length;
  const allOn = allIds.length > 0 && selectedCount === allIds.length;

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted-foreground">בחירה מהירה:</span>
      {groupings
        .filter((g) => g.groups.length > 1)
        .map((g) => (
          <select
            key={g.label}
            value=""
            onChange={(e) => {
              const grp = g.groups.find((x) => x.key === e.target.value);
              if (!grp) return;
              const fullyOn = grp.ids.every((id) => selected.has(id));
              onSetMany(grp.ids, !fullyOn);
            }}
            className="max-w-[16rem] rounded border bg-background px-2 py-1"
          >
            <option value="">לפי {g.label}…</option>
            {g.groups.map((grp) => {
              const on = grp.ids.filter((id) => selected.has(id)).length;
              const mark = on === grp.ids.length ? "✓ " : on > 0 ? "◐ " : "";
              return (
                <option key={grp.key} value={grp.key}>
                  {mark}
                  {grp.label} ({grp.ids.length})
                </option>
              );
            })}
          </select>
        ))}
      <button
        type="button"
        onClick={() => onSetMany(allIds, !allOn)}
        disabled={allIds.length === 0}
        className="rounded border px-2 py-1 hover:bg-muted disabled:opacity-50"
      >
        {allOn ? "נקה הכל" : `בחר הכל (${allIds.length})`}
      </button>
      {selectedCount > 0 && !allOn && (
        <button type="button" onClick={onClear} className="rounded border px-2 py-1 hover:bg-muted">
          נקה ({selectedCount})
        </button>
      )}
      <span className="text-muted-foreground opacity-70">· Shift+קליק לבחירת טווח</span>
    </div>
  );
}
