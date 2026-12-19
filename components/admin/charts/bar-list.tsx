import Link from "next/link"
import { cn } from "@/lib/utils"

export type BarRow = { key: string; label: string; value: number; display: string; note?: string; href?: string }

/**
 * Ranked bars, one hue: every row is a name, a bar on a shared zero line, and its figure. The figures
 * are printed, so there is nothing to hover for.
 */
export function BarList({ rows, color, max, className }: { rows: BarRow[]; color: string; /** Full-width value; defaults to the largest row. */ max?: number; className?: string }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value))
  return (
    <ul className={cn("space-y-2.5", className)}>
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 text-sm">
          {r.href ? (
            <Link href={r.href} className="truncate text-ink-body underline-offset-4 hover:text-ink hover:underline">
              {r.label}
            </Link>
          ) : (
            <span className="truncate text-ink-body">{r.label}</span>
          )}
          <span className="tabular-nums">
            <span className="font-semibold text-ink">{r.display}</span>
            {r.note ? <span className="ml-2 inline-block min-w-9 text-right text-ink-muted">{r.note}</span> : null}
          </span>
          <span className="col-span-2 block h-1.5 overflow-hidden rounded-full bg-ink/[0.07]" aria-hidden="true">
            <span className="block h-full rounded-full" style={{ width: `${Math.max(1.5, Math.min(100, (r.value / top) * 100))}%`, background: color }} />
          </span>
        </li>
      ))}
    </ul>
  )
}
