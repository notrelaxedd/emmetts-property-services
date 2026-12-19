"use client"

import * as React from "react"
import { ChartNoAxesCombined, Table2 } from "lucide-react"
import { cn } from "@/lib/utils"

export type LegendItem = { label: string; color: string; shape?: "line" | "box" }
export type ChartTable = { head: string[]; rows: (string | number)[][] }

/** Legend key: a short stroke for lines, a small block for bars and slices. */
export function LegendKey({ color, shape = "box" }: { color: string; shape?: "line" | "box" }) {
  return shape === "line" ? (
    <span aria-hidden="true" className="inline-block h-0.5 w-4 shrink-0 rounded-full" style={{ background: color }} />
  ) : (
    <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />
  )
}

/**
 * A chart's frame on the console: title, what it shows, a legend when there is more than one series,
 * and a switch to the same numbers as a table (the chart is never the only way to read a value).
 */
export function ChartPanel({
  title,
  note,
  legend,
  table,
  action,
  center,
  className,
  children,
}: {
  title: string
  note?: React.ReactNode
  legend?: LegendItem[]
  table?: ChartTable
  /** Top-right slot beside the table switch (a "View all" link). */
  action?: React.ReactNode
  /** Center the body vertically when the panel is stretched taller than its content. */
  center?: boolean
  className?: string
  children: React.ReactNode
}) {
  const [asTable, setAsTable] = React.useState(false)
  return (
    <section className={cn("console-panel flex min-w-0 flex-col p-4", className)}>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="console-panel-title">{title}</h2>
          {note ? <p className="mt-0.5 text-xs text-ink-muted">{note}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {action}
          {table ? (
            <button
              type="button"
              onClick={() => setAsTable((v) => !v)}
              aria-pressed={asTable}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-ink/15 px-2 text-xs font-medium text-ink-body transition-colors hover:border-brand-green/60 hover:text-ink"
            >
              {asTable ? <ChartNoAxesCombined className="size-3.5" aria-hidden="true" /> : <Table2 className="size-3.5" aria-hidden="true" />}
              {asTable ? "Chart" : "Table"}
            </button>
          ) : null}
        </div>
      </header>
      {legend && legend.length > 1 && !asTable ? (
        <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-body">
          {legend.map((l) => (
            <li key={l.label} className="flex items-center gap-1.5">
              <LegendKey color={l.color} shape={l.shape} />
              {l.label}
            </li>
          ))}
        </ul>
      ) : null}
      <div className={cn("mt-3 min-w-0 flex-1", center && !asTable && "flex flex-col justify-center")}>
        {asTable && table ? (
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ink/10 text-left text-xs uppercase tracking-wide text-ink-muted">
                  {table.head.map((h, i) => (
                    <th key={h} scope="col" className={cn("py-1.5 font-semibold", i > 0 && "pl-3 text-right")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, ri) => (
                  <tr key={ri} className="border-b border-ink/[0.06] last:border-0">
                    {r.map((c, ci) => (
                      <td key={ci} className={cn("py-1.5", ci > 0 ? "pl-3 text-right tabular-nums text-ink" : "text-ink-body")}>
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  )
}

/** The floating readout shared by the charts: values lead, names follow. */
export function ChartTip({
  x,
  y,
  width,
  title,
  rows,
}: {
  /** Anchor inside the chart, in px from its left / top. */
  x: number
  y: number
  /** Chart width, to flip the readout before it runs off the right edge. */
  width: number
  title: string
  rows: { label: string; value: string; color: string; shape?: "line" | "box" }[]
}) {
  const flip = x > width / 2
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-raised min-w-36 rounded-lg border border-ink/15 bg-gray-light px-3 py-2 text-xs shadow-[0_12px_30px_-12px_rgb(0_0_0/0.9)]"
      style={{ top: Math.max(0, y), left: flip ? undefined : x + 12, right: flip ? width - x + 12 : undefined }}
    >
      <p className="font-semibold text-ink">{title}</p>
      <ul className="mt-1 space-y-0.5">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center gap-2">
            <LegendKey color={r.color} shape={r.shape ?? "line"} />
            <span className="font-semibold tabular-nums text-ink">{r.value}</span>
            <span className="text-ink-muted">{r.label}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
