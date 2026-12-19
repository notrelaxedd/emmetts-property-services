"use client"

import * as React from "react"
import { niceScale } from "@/lib/dashboard/math"
import { ChartTip } from "./chart-panel"
import { fmtTick, fmtValue, type Unit } from "./palette"
import { useMeasure } from "./use-measure"

export type TrendSeries = {
  name: string
  color: string
  /** One value per label; null = no data yet (the line stops there). */
  values: (number | null)[]
  /** Soft wash under the line. */
  area?: boolean
}

/**
 * Lines over time on one shared axis. Hover or focus (arrow keys) drops a crosshair on the nearest
 * point and reads out every series there; each line's last value is labelled at its end.
 */
export function TrendChart({
  labels,
  series,
  unit = "usd",
  height = 300,
  label,
}: {
  labels: string[]
  series: TrendSeries[]
  unit?: Unit
  height?: number
  /** What the chart shows, for screen readers. */
  label: string
}) {
  const [ref, width] = useMeasure<HTMLDivElement>(720)
  const [at, setAt] = React.useState<number | null>(null)

  const pad = { top: 14, right: 64, bottom: 26, left: 46 }
  const w = Math.max(10, width - pad.left - pad.right)
  const h = height - pad.top - pad.bottom
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  const scale = niceScale(Math.max(1, ...all))
  // A running total can dip below zero in a slow stretch: the plot reaches down just far enough to show it.
  const lo = Math.min(0, ...all)
  const span = scale.max - lo || 1
  const x = (i: number) => pad.left + (labels.length > 1 ? (i / (labels.length - 1)) * w : w / 2)
  const y = (v: number) => pad.top + h - ((v - lo) / span) * h
  const ticks: number[] = []
  for (let t = 0; t <= scale.max + 1e-9; t += scale.step) ticks.push(t)
  // The last index any series has a value at: where the crosshair starts on focus.
  const lastIndex = Math.max(0, ...series.map((s) => s.values.reduce<number>((m, v, i) => (v !== null ? i : m), 0)))
  // Skip x labels that would crowd on a narrow chart.
  const every = Math.ceil(labels.length / Math.max(2, Math.floor(w / 44)))

  const paths = series.map((s) => {
    const pts = s.values.map((v, i) => (v === null ? null : ([x(i), y(v)] as const))).filter((p): p is readonly [number, number] => p !== null)
    const line = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ")
    const area = pts.length > 1 ? `${line} L${pts[pts.length - 1][0].toFixed(1)} ${y(lo).toFixed(1)} L${pts[0][0].toFixed(1)} ${y(lo).toFixed(1)} Z` : ""
    return { s, pts, line, area }
  })
  // End labels: nudge apart when two lines finish close together.
  const ends = paths
    .filter((p) => p.pts.length)
    .map((p) => ({ name: p.s.name, value: p.s.values.filter((v): v is number => v !== null).slice(-1)[0], px: p.pts[p.pts.length - 1][0], py: p.pts[p.pts.length - 1][1] }))
    .sort((a, b) => a.py - b.py)
  for (let i = 1; i < ends.length; i++) if (ends[i].py - ends[i - 1].py < 14) ends[i].py = ends[i - 1].py + 14

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const i = Math.round(((e.clientX - box.left - pad.left) / w) * (labels.length - 1))
    setAt(Math.max(0, Math.min(lastIndex, i)))
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
    e.preventDefault()
    setAt((cur) => Math.max(0, Math.min(lastIndex, (cur ?? lastIndex) + (e.key === "ArrowLeft" ? -1 : 1))))
  }

  return (
    <div ref={ref} className="relative overflow-hidden" style={{ height }}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`${label}. Use the left and right arrow keys to read each point.`}
        tabIndex={0}
        className="block touch-pan-y outline-none [&:focus-visible_.focus-ring]:opacity-100"
        onPointerMove={onMove}
        onPointerLeave={() => setAt(null)}
        onFocus={() => setAt((cur) => cur ?? lastIndex)}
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
        {labels.map((l, i) =>
          i % every === 0 ? (
            <text key={l} x={x(i)} y={height - 8} textAnchor="middle" fontSize={11} className="fill-ink-muted">
              {l}
            </text>
          ) : null,
        )}
        {paths.map(({ s, area }) => (s.area && area ? <path key={`${s.name}-area`} d={area} fill={s.color} opacity={0.1} /> : null))}
        {at !== null ? <line x1={x(at)} x2={x(at)} y1={pad.top} y2={pad.top + h} className="stroke-ink/20" strokeWidth={1} /> : null}
        {paths.map(({ s, line, pts }) => (
          <g key={s.name}>
            <path d={line} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {pts.length ? <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r={4} fill={s.color} className="stroke-white" strokeWidth={2} /> : null}
            {at !== null && s.values[at] !== null && s.values[at] !== undefined ? (
              <circle cx={x(at)} cy={y(s.values[at] as number)} r={4.5} fill={s.color} className="stroke-white" strokeWidth={2} />
            ) : null}
          </g>
        ))}
        {at === null
          ? ends.map((e) => (
              <text key={e.name} x={e.px + 9} y={e.py} dy="0.32em" fontSize={11} fontWeight={600} className="fill-ink">
                {fmtTick(e.value, unit, Math.max(10000, scale.max))}
              </text>
            ))
          : null}
      </svg>
      {at !== null ? (
        <ChartTip
          x={x(at)}
          y={pad.top}
          width={width}
          title={labels[at]}
          rows={series.filter((s) => s.values[at] !== null && s.values[at] !== undefined).map((s) => ({ label: s.name, value: fmtValue(s.values[at] as number, unit), color: s.color }))}
        />
      ) : null}
    </div>
  )
}
