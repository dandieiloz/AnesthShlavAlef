/**
 * Minimal toast API for client components: `showToast({ title, actionLabel,
 * onAction })` from anywhere; the root <Toaster /> renders them.
 */
export interface ToastInput {
  title: string;
  description?: string;
  /** Optional action button, e.g. "Undo". */
  actionLabel?: string;
  onAction?: () => void;
  /** Milliseconds before it closes on its own (default 5000). */
  duration?: number;
}

export type ToastItem = ToastInput & { id: number };

type Listener = (toast: ToastItem) => void;

let listener: Listener | null = null;
let nextId = 1;

export function showToast(toast: ToastInput): void {
  listener?.({ ...toast, id: nextId++ });
}

/** Used by <Toaster />; only one is mounted. */
export function subscribeToasts(l: Listener): () => void {
  listener = l;
  return () => {
    if (listener === l) listener = null;
  };
}
