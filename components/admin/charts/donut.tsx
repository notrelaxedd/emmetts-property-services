"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

export type DonutPart = { key: string; label: string; value: number; color: string }

const pct = (share: number) => (share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`)

/**
 * One whole split into a few parts: a ring with the total in the middle, and beside it every part's
 * name, count and share, so nothing has to be read off the ring. Hovering or focusing a row lifts
 * its slice (and the other way round).
 */
export function Donut({ parts, total, caption, label }: { parts: DonutPart[]; total: string; caption: string; label: string }) {
  const [on, setOn] = React.useState<string | null>(null)
  const sum = parts.reduce((s, p) => s + p.value, 0)
  const size = 176
  const r = 66
  const stroke = 22
  const c = 2 * Math.PI * r
  // A 2px surface-colored gap between slices (as arc length), dropped for a lone slice.
  const gap = parts.length > 1 ? 2.5 : 0
  let acc = 0
  const arcs = parts.map((p) => {
    const len = sum ? (p.value / sum) * c : 0
    const arc = { ...p, share: sum ? p.value / sum : 0, dash: Math.max(0.5, len - gap), offset: acc }
    acc += len
    return arc
  })

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className="-rotate-90">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" className="stroke-ink/[0.06]" strokeWidth={stroke} />
          {arcs.map((a) => (
            <circle
              key={a.key}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={a.color}
              strokeWidth={on === a.key ? stroke + 5 : stroke}
              strokeDasharray={`${a.dash} ${c - a.dash}`}
              strokeDashoffset={-a.offset}
              opacity={on === null || on === a.key ? 1 : 0.4}
              className="transition-[stroke-width,opacity] duration-150"
              onPointerEnter={() => setOn(a.key)}
              onPointerLeave={() => setOn(null)}
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="console-figure text-3xl">{on ? arcs.find((a) => a.key === on)?.value.toLocaleString("en-US") : total}</span>
          <span className="mt-1 max-w-24 text-xs leading-tight text-ink-muted">{on ? arcs.find((a) => a.key === on)?.label : caption}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 text-sm">
        {arcs.map((a) => (
          <li key={a.key}>
            <button
              type="button"
              onPointerEnter={() => setOn(a.key)}
              onPointerLeave={() => setOn(null)}
              onFocus={() => setOn(a.key)}
              onBlur={() => setOn(null)}
              className={cn(
                "grid w-full cursor-default grid-cols-[auto_minmax(0,1fr)_auto_3rem] items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors",
                on === a.key && "bg-ink/[0.06]",
              )}
            >
              <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: a.color, boxShadow: on === a.key ? `0 0 0 3px rgb(var(--c-white)), 0 0 0 4px ${a.color}` : undefined }} />
              <span className="truncate text-ink-body">{a.label}</span>
              <span className="font-semibold tabular-nums text-ink">{a.value.toLocaleString("en-US")}</span>
              <span className="text-right tabular-nums text-ink-muted">{pct(a.share)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
