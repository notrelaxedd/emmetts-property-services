/**
 * A small trend line for a stat tile: the shape of the last few periods, the latest one marked.
 * Decorative beside its figure (the tile states the value), so it is hidden from screen readers.
 */
export function Sparkline({ values, color, width = 96, height = 32, className }: { values: number[]; color: string; width?: number; height?: number; className?: string }) {
  if (values.length < 2) return null
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const span = hi - lo || 1
  const px = (i: number) => 3 + (i / (values.length - 1)) * (width - 6)
  const py = (v: number) => height - 4 - ((v - lo) / span) * (height - 8)
  const line = values.map((v, i) => `${i ? "L" : "M"}${px(i).toFixed(1)} ${py(v).toFixed(1)}`).join(" ")
  const lastX = px(values.length - 1)
  const lastY = py(values[values.length - 1])
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" className={className}>
      <path d={`${line} L${lastX.toFixed(1)} ${height} L3 ${height} Z`} fill={color} opacity={0.12} />
      <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lastX} cy={lastY} r={3.5} fill={color} className="stroke-white" strokeWidth={2} />
    </svg>
  )
}
