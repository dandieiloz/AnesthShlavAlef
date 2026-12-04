import Link from "next/link";
import { AlertTriangle, Flag, HeartHandshake } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { InstallButton } from "@/components/InstallButton";

interface FooterProps {
  t: { tagline: string; credits: string; contribute: string; reportIssue: string; install: string; disclaimer: string };
}

/** Pill link: a real tap target on phones, quiet on desktop. */
const pill =
  "inline-flex items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground";

export function SiteFooter({ t }: FooterProps) {
  const version = process.env.NEXT_PUBLIC_APP_VERSION;

  return (
    <footer className="mt-auto">
      <Separator />
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 sm:py-5">
        {/* Tier 1: identity + actions */}
        <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-between">
          <span className="text-center text-sm font-medium text-foreground/80 sm:text-start">{t.tagline}</span>
          <nav className="flex flex-wrap items-center justify-center gap-2" aria-label="footer">
            <InstallButton label={t.install} className={pill} />
            <Link href="/study/report" className={pill}>
              <Flag className="h-3.5 w-3.5" />
              {t.reportIssue}
            </Link>
            <Link href="/contribute" className={pill}>
              <HeartHandshake className="h-3.5 w-3.5" />
              {t.contribute}
            </Link>
          </nav>
        </div>

        {/* Tier 2: disclaimer callout */}
        <p className="flex items-start gap-2 rounded-lg border border-red-500/25 bg-red-500/5 px-3 py-2.5 text-xs leading-relaxed text-red-700 dark:text-red-300 sm:mx-auto sm:max-w-3xl sm:items-center">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 sm:mt-0" aria-hidden="true" />
          <span className="text-pretty">{t.disclaimer}</span>
        </p>

        {/* Tier 3: credits + meta */}
        <div className="flex flex-col items-center gap-1 text-center text-[11px] text-muted-foreground sm:flex-row sm:justify-between sm:text-start">
          <Link href="/about" className="text-balance transition-colors underline-offset-2 hover:text-foreground hover:underline">
            {t.credits}
          </Link>
          <span className="text-muted-foreground/70" dir="ltr">
            © {new Date().getFullYear()}
            {version ? ` · ${version}` : ""}
          </span>
        </div>
      </div>
    </footer>
  );
}
