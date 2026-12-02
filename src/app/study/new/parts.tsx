"use client";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/** A numbered card that groups one step of the quiz builder. */
export function Section({
  step,
  title,
  hint,
  action,
  children,
  className,
}: {
  step?: number;
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border bg-card p-4 shadow-sm sm:p-5", className)}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-start gap-3">
          {step != null && (
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold tabular-nums text-primary"
            >
              {step}
            </span>
          )}
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold leading-6 sm:text-lg">{title}</h2>
            {hint && <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">{hint}</p>}
          </div>
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/**
 * A selectable card used as one option of a radio group (quiz mode, answer
 * mode, review source, exam year…).
 */
export function ChoiceCard({
  selected,
  onSelect,
  icon: Icon,
  title,
  description,
  meta,
  disabled,
  compact,
  className,
}: {
  selected: boolean;
  onSelect: () => void;
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  disabled?: boolean;
  /** Hide the description below `sm` so 2-up phone grids stay short. */
  compact?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "group relative flex w-full min-w-0 items-start gap-3 rounded-xl border p-3 text-start transition-all sm:p-4",
        "disabled:cursor-not-allowed disabled:opacity-50",
        selected
          ? "border-primary bg-primary/[0.07] shadow-sm ring-1 ring-primary"
          : "bg-card hover:border-primary/40 hover:bg-muted/50",
        className,
      )}
    >
      {Icon && (
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors",
            selected ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground group-hover:text-foreground",
          )}
        >
          <Icon className="h-[18px] w-[18px]" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className={cn("text-sm font-semibold leading-5", selected && "text-primary")}>{title}</span>
          {meta}
        </span>
        {description && (
          <span
            className={cn(
              "mt-0.5 block text-xs leading-snug text-muted-foreground",
              compact && "hidden sm:block",
            )}
          >
            {description}
          </span>
        )}
      </span>
    </button>
  );
}

/** A labelled on/off switch that posts `name=1` with the form while on. */
export function ToggleRow({
  checked,
  onChange,
  label,
  description,
  name,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  name?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="text-sm font-medium leading-5">{label}</p>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={typeof label === "string" ? label : undefined}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors",
          checked ? "bg-primary" : "bg-muted-foreground/30",
        )}
      >
        <span
          className={cn(
            "absolute h-5 w-5 rounded-full bg-white shadow transition-all",
            checked ? "start-[22px]" : "start-0.5",
          )}
        />
      </button>
      {name && checked && <input type="hidden" name={name} value="1" />}
    </div>
  );
}

/** Round check indicator used on selectable tiles. */
export function CheckDot({ checked, className }: { checked: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all",
        checked ? "scale-100 border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40 bg-background",
        className,
      )}
    >
      <Check className={cn("h-3 w-3 transition-opacity", checked ? "opacity-100" : "opacity-0")} strokeWidth={3} />
    </span>
  );
}

/**
 * Phone/tablet action bar pinned to the bottom of the screen (above the phone
 * tab bar). Hidden on desktop, where the summary panel is sticky instead.
 */
export function MobileActionBar({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <>
      {/* Spacer so the last section isn't hidden behind the bar. */}
      <div aria-hidden="true" className="h-20 lg:hidden" />
      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t bg-card/95 px-4 py-3 shadow-[0_-4px_16px_-8px_rgba(0,0,0,0.25)] backdrop-blur-md sm:bottom-0 sm:pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          <div className="min-w-0 text-sm">{summary}</div>
          {children}
        </div>
      </div>
    </>
  );
}
