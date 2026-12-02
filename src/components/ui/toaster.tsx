"use client";
import { useEffect, useState } from "react";
import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast";
import { subscribeToasts, type ToastItem } from "@/lib/toast";

/** At most this many toasts on screen; older ones drop off. */
const MAX_TOASTS = 3;

export function Toaster() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(
    () => subscribeToasts((toast) => setToasts((prev) => [...prev, toast].slice(-MAX_TOASTS))),
    [],
  );

  const remove = (id: number) => setToasts((prev) => prev.filter((t) => t.id !== id));

  return (
    <ToastProvider>
      {toasts.map((t) => (
        <Toast
          key={t.id}
          duration={t.duration ?? 5000}
          onOpenChange={(open) => {
            if (!open) remove(t.id);
          }}
        >
          <div className="grid gap-1">
            <ToastTitle>{t.title}</ToastTitle>
            {t.description && <ToastDescription>{t.description}</ToastDescription>}
          </div>
          {t.actionLabel && t.onAction && (
            <ToastAction altText={t.actionLabel} onClick={t.onAction}>
              {t.actionLabel}
            </ToastAction>
          )}
          <ToastClose />
        </Toast>
      ))}
      <ToastViewport />
    </ToastProvider>
  );
}
