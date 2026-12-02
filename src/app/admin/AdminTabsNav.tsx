"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const ADMIN_TABS = [
  { href: "/admin/users", label: "משתמשים" },
  { href: "/admin/hospitals", label: "בתי חולים" },
  { href: "/admin/chapters", label: "ניהול פרקים" },
  { href: "/admin/queue", label: "מרכז התור" },
  { href: "/admin/candidates", label: "מועמדי חילול" },
  { href: "/admin/questions", label: "שאלות" },
  { href: "/admin/submissions", label: "שאלות שנשלחו" },
  { href: "/admin/reports", label: "דיווחים" },
  { href: "/admin/debug-reports", label: "דיווחי באג" },
  { href: "/admin/formatting-issues", label: "בעיות עיצוב" },
  { href: "/admin/demo-plan", label: "תוכנית דמו" },
  { href: "/admin/announcements", label: "הודעות" },
] as const;

export type AdminTabHref = (typeof ADMIN_TABS)[number]["href"];

function isTabActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminTabsNav({ badges }: { badges?: Partial<Record<AdminTabHref, number>> }) {
  const pathname = usePathname();

  return (
    <nav aria-label="Admin sections" className="overflow-x-auto">
      <div className="inline-flex min-w-full items-center gap-2 rounded-xl border bg-card p-1 text-sm text-muted-foreground sm:flex sm:min-w-0 sm:flex-wrap">
        {ADMIN_TABS.map((tab) => {
          const active = isTabActive(pathname, tab.href);
          const count = badges?.[tab.href] ?? 0;

          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={cn(
                "inline-flex flex-1 items-center justify-center whitespace-nowrap rounded-lg px-4 py-2 font-medium transition-colors",
                "hover:bg-muted hover:text-foreground",
                active && "bg-background text-foreground shadow-sm"
              )}
              aria-current={active ? "page" : undefined}
            >
              {tab.label}
              {count > 0 && (
                <span className="ms-2 inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-destructive px-1.5 py-0.5 text-[10px] font-semibold leading-none text-destructive-foreground">
                  {count > 99 ? "99+" : count}
                </span>
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}