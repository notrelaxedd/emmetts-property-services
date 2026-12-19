/**
 * Chart colors for the owner console (always on the console's near-black surface, #0A100C).
 *
 * SERIES is a fixed order, never cycled: every run of neighbours in it clears the colorblind and
 * normal-vision separation checks and 3:1 against the surface, so draw series in this order and fold
 * anything past the end into OTHER. Text never wears these: labels, values, gridlines and the ring
 * around a marker use the themed ink / surface classes (fill-ink, stroke-white…), so a printed chart
 * comes out dark-on-white.
 */
export const SERIES = ["#1fb455", "#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#9887ef", "#eb6263"] as const

/** The three money lines keep one color each across the console. */
export const MONEY = { kept: SERIES[0], made: SERIES[1], spent: SERIES[2] } as const

/** The pooled "everything else" slice. */
export const OTHER = "#5e6d64"

const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })

export type Unit = "usd" | "count"

/** A value as read in a tooltip or table: "$1,234.50", "63". */
export function fmtValue(n: number, unit: Unit): string {
  if (unit === "count") return Math.round(n).toLocaleString("en-US")
  return Number.isInteger(n) ? usd0.format(n) : usd2.format(n)
}

/** An axis tick: in full under 10,000 on a short axis, compact ("$10K") on one that reaches it. */
export function fmtTick(n: number, unit: Unit, axisMax: number): string {
  const body = axisMax >= 10000 ? compact.format(n) : Math.round(n).toLocaleString("en-US")
  return unit === "usd" ? `$${body}` : body
}
