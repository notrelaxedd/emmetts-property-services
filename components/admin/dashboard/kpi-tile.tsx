import type * as React from "react"
import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from "lucide-react"
import { Sparkline } from "@/components/admin/charts/sparkline"
import { cn } from "@/lib/utils"

export type Delta = {
  /** Whole percent against the comparison period; null = nothing to compare with. */
  pct: number | null
  /** "vs. the same stretch of 2025" */
  against: string
  /** Shown instead when there is nothing to compare with: "No 2025 numbers to compare with". */
  none: string
  /** Whether a rise is good news (money made) or bad (money spent). */
  upIsGood?: boolean
}

/** The change line under a figure: an arrow, the signed percent and what it is measured against. */
export function DeltaLine({ delta, className }: { delta: Delta; className?: string }) {
  const { pct, against, none, upIsGood = true } = delta
  if (pct === null) return <p className={cn("text-xs text-ink-muted", className)}>{none}</p>
  const flat = pct === 0
  const good = flat ? null : pct > 0 === upIsGood
  const Icon = flat ? Minus : pct > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <p className={cn("flex flex-wrap items-center gap-x-1.5 text-xs text-ink-muted", className)}>
      <span className={cn("inline-flex items-center gap-0.5 font-semibold", good === null ? "text-ink-body" : good ? "text-brand-green-dark" : "text-destructive")}>
        <Icon className="size-3.5" aria-hidden="true" />
        {pct > 0 ? "+" : ""}
        {pct}%
      </span>
      {against}
    </p>
  )
}

/**
 * A headline number on the dashboard: icon, label, the figure, how it moved, and (optionally) the
 * shape of the year so far. `lead` is the one tile the page leads with.
 */
export function KpiTile({
  icon: Icon,
  label,
  value,
  delta,
  hint,
  trend,
  color,
  lead,
  className,
}: {
  icon: LucideIcon
  label: string
  value: React.ReactNode
  delta?: Delta
  hint?: React.ReactNode
  /** One value per period for the sparkline. */
  trend?: number[]
  /** The figure's series color (icon chip and sparkline). */
  color: string
  lead?: boolean
  className?: string
}) {
  return (
    <div
      className={cn("console-panel relative flex items-start gap-3.5 overflow-hidden p-4", className)}
      style={lead ? { backgroundImage: `linear-gradient(135deg, ${color}38, transparent 62%)`, borderColor: `${color}66` } : undefined}
    >
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-full"
        style={{ background: lead ? color : `${color}26`, color: lead ? "#03140a" : color, boxShadow: lead ? `0 0 24px -4px ${color}` : undefined }}
      >
        <Icon className="size-5" strokeWidth={2.25} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="console-panel-title text-ink-body">{label}</p>
        <p className={cn("console-figure mt-1.5", lead ? "text-[2.25rem] sm:text-5xl" : "text-3xl")}>{value}</p>
        {delta ? <DeltaLine delta={delta} className="mt-2" /> : null}
        {hint ? <p className="mt-1 text-xs text-ink-muted">{hint}</p> : null}
      </div>
      {trend && trend.length > 1 ? <Sparkline values={trend} color={color} width={lead ? 120 : 76} height={lead ? 34 : 26} className="absolute right-4 top-3.5" /> : null}
    </div>
  )
}
