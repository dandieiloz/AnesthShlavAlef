import { Skeleton } from "@/components/ui/skeleton";

/**
 * Placeholder shapes shown by route `loading.tsx` files while the server
 * renders the real page. Having a loading boundary also lets Next.js prefetch
 * these dynamic routes, so navigation responds instantly.
 */
function Title() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-7 w-48" />
      <Skeleton className="h-4 w-72 max-w-full" />
    </div>
  );
}

function CardBlock({ className = "h-28" }: { className?: string }) {
  return <Skeleton className={`w-full rounded-xl ${className}`} />;
}

export function HomeSkeleton() {
  return (
    <div className="space-y-6 sm:space-y-8" aria-busy="true">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-10 w-full sm:w-32" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <CardBlock className="h-48 lg:col-span-2" />
        <CardBlock className="h-48" />
      </div>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <CardBlock className="h-20" />
        <CardBlock className="h-20" />
        <CardBlock className="h-20" />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <CardBlock className="h-40" />
        <CardBlock className="h-40" />
      </div>
    </div>
  );
}

export function ListSkeleton({ tabs = false }: { tabs?: boolean }) {
  return (
    <div className="space-y-6" aria-busy="true">
      <Title />
      {tabs && <Skeleton className="h-10 w-full max-w-md rounded-lg" />}
      <CardBlock className="h-24" />
      <div className="space-y-3">
        {Array.from({ length: 5 }, (_, i) => (
          <CardBlock key={i} className="h-16" />
        ))}
      </div>
    </div>
  );
}

export function StatsSkeleton() {
  return (
    <div className="space-y-8" aria-busy="true">
      <Title />
      <CardBlock className="h-32" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <CardBlock key={i} className="h-24" />
        ))}
      </div>
      <CardBlock className="h-40" />
      <CardBlock className="h-64" />
    </div>
  );
}

export function NarrowSkeleton() {
  return (
    <div className="mx-auto max-w-3xl space-y-5" aria-busy="true">
      <Skeleton className="h-4 w-24" />
      <Title />
      <CardBlock className="h-64" />
      <CardBlock className="h-32" />
    </div>
  );
}

/** The quiz runner: focus bar, question, four options, actions. */
export function QuizSkeleton() {
  return (
    <div className="mx-auto max-w-3xl space-y-5" aria-busy="true">
      <div className="space-y-2 border-b pb-2">
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-6 w-28" />
        </div>
        <Skeleton className="h-1.5 w-full rounded-full" />
      </div>
      <div className="flex items-center gap-2">
        <Skeleton className="h-5 w-14 rounded-full" />
        <Skeleton className="h-4 w-48" />
      </div>
      <div className="space-y-5 rounded-xl border bg-card p-6">
        <div className="space-y-2">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-11/12" />
          <Skeleton className="h-5 w-2/3" />
        </div>
        <div className="space-y-3">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-11 w-full rounded-md" />
      </div>
    </div>
  );
}

/** The quiz builder: mode cards, picker list, summary column. */
export function BuilderSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 sm:space-y-6" aria-busy="true">
      <Skeleton className="h-4 w-16" />
      <Title />
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <CardBlock key={i} className="h-20" />
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-3">
          <Skeleton className="h-10 w-full rounded-lg" />
          {Array.from({ length: 6 }, (_, i) => (
            <CardBlock key={i} className="h-14" />
          ))}
        </div>
        <CardBlock className="hidden h-72 lg:block" />
      </div>
    </div>
  );
}
