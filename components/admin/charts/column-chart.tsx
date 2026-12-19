"use client"

import * as React from "react"
import { niceScale } from "@/lib/dashboard/math"
import { ChartTip } from "./chart-panel"
import { fmtTick, fmtValue, type Unit } from "./palette"
import { useMeasure } from "./use-measure"

export type ColumnSeries = { name: string; color: string; values: number[] }

/**
 * Side-by-side columns per label (months), one shared zero baseline. Hover or focus (arrow keys) a
 * group to read every series in it. `dim` marks groups with nothing to show yet (months ahead).
 */
export function ColumnChart({
  labels,
  series,
  dim,
  unit = "usd",
  height = 220,
  label,
}: {
  labels: string[]
  series: ColumnSeries[]
  dim?: boolean[]
  unit?: Unit
  height?: number
  label: string
}) {
  const [ref, width] = useMeasure<HTMLDivElement>(560)
  const [at, setAt] = React.useState<number | null>(null)

  const pad = { top: 10, right: 6, bottom: 26, left: 46 }
  const w = Math.max(10, width - pad.left - pad.right)
  const h = height - pad.top - pad.bottom
  const scale = niceScale(Math.max(1, ...series.flatMap((s) => s.values)))
  const band = w / labels.length
  const gap = 2
  // Thin bars: never wider than 24px, and the band's leftover stays as air.
  const bar = Math.max(3, Math.min(24, (band * 0.62 - gap * (series.length - 1)) / series.length))
  const groupW = bar * series.length + gap * (series.length - 1)
  const y = (v: number) => pad.top + h - (Math.max(0, v) / scale.max) * h
  const ticks: number[] = []
  for (let t = 0; t <= scale.max + 1e-9; t += scale.step) ticks.push(t)
  const every = Math.ceil(labels.length / Math.max(2, Math.floor(w / 40)))
  const usable = labels.map((_, i) => i).filter((i) => !dim?.[i])
  const last = usable.length ? usable[usable.length - 1] : 0

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const i = Math.floor((e.clientX - box.left - pad.left) / band)
    setAt(i >= 0 && i < labels.length && !dim?.[i] ? i : null)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
    e.preventDefault()
    setAt((cur) => Math.max(0, Math.min(last, (cur ?? last) + (e.key === "ArrowLeft" ? -1 : 1))))
  }
  // A top-rounded column standing on the baseline (square at the foot).
  const column = (cx: number, top: number, bw: number) => {
    const base = pad.top + h
    const r = Math.min(4, bw / 2, Math.max(0, base - top))
    return `M${cx} ${base} V${top + r} Q${cx} ${top} ${cx + r} ${top} H${cx + bw - r} Q${cx + bw} ${top} ${cx + bw} ${top + r} V${base} Z`
  }

  return (
    <div ref={ref} className="relative overflow-hidden" style={{ height }}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`${label}. Use the left and right arrow keys to read each month.`}
        tabIndex={0}
        className="block touch-pan-y outline-none [&:focus-visible_.focus-ring]:opacity-100"
        onPointerMove={onMove}
        onPointerLeave={() => setAt(null)}
        onFocus={() => setAt((cur) => cur ?? last)}
        onBlur={() => setAt(null)}
        onKeyDown={onKey}
      >
        <rect x={1} y={1} width={width - 2} height={height - 2} rx={8} fill="none" className="focus-ring stroke-brand-green-dark opacity-0" strokeWidth={2} />
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={pad.left + w} y1={y(t)} y2={y(t)} className={t === 0 ? "stroke-ink/20" : "stroke-ink/[0.08]"} strokeWidth={1} />
            <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} className="fill-ink-muted" style={{ fontVariantNumeric: "tabular-nums" }}>
              {fmtTick(t, unit, scale.max)}
            </text>
          </g>
        ))}
        {at !== null ? <rect x={pad.left + at * band} y={pad.top} width={band} height={h} className="fill-ink/[0.05]" rx={4} /> : null}
        {labels.map((l, i) => {
          const gx = pad.left + i * band + (band - groupW) / 2
          return (
            <g key={l} opacity={at === null || at === i ? 1 : 0.55}>
              {series.map((s, si) => (s.values[i] > 0 ? <path key={s.name} d={column(gx + si * (bar + gap), y(s.values[i]), bar)} fill={s.color} /> : null))}
              {i % every === 0 ? (
                <text x={pad.left + i * band + band / 2} y={height - 8} textAnchor="middle" fontSize={11} className={dim?.[i] ? "fill-ink-muted/50" : "fill-ink-muted"}>
                  {l}
                </text>
              ) : null}
            </g>
          )
        })}
      </svg>
      {at !== null ? (
        <ChartTip
          x={pad.left + at * band + band / 2}
          y={pad.top}
          width={width}
          title={labels[at]}
          rows={series.map((s) => ({ label: s.name, value: fmtValue(s.values[at], unit), color: s.color, shape: "box" as const }))}
        />
      ) : null}
    </div>
  )
}
