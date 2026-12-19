/**
 * Pure year math for the owner console's dashboard. No I/O.
 *
 * Every month is run through the Money page's own `summarizeMonth`, so a month here always equals the
 * same month there: Made = quotes paid in the month, Spent = card fees + crew + expenses + flyer pay +
 * AI, Kept = Made − Spent. All dates are local "YYYY-MM-DD" strings in the business timezone.
 */
import { round2, sum, summarizeMonth, type MoneyJob, type MoneyQuote } from "@/app/admin/money/math"

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const

/** A paid quote with the local date the money came in. */
export type DashQuote = MoneyQuote & { paidOn: string }
/** A finished job with the local date it was completed. */
export type DashJob = MoneyJob & { doneOn: string }
export type DashExpense = { date: string; category: string; amount: number }
export type DashDated = { date: string; amount: number }

export type DashInput = {
  year: number
  /** Last local date counted, inclusive: today for the current year, Dec 31 for a past one. */
  through: string
  paidQuotes: readonly DashQuote[]
  doneJobs: readonly DashJob[]
  payouts: readonly { job_id: string; amount: number }[]
  /** Every quote a done job points at (for estimated labor and owner-set profit). */
  quotesById: ReadonlyMap<string, MoneyQuote>
  expenses: readonly DashExpense[]
  flyerBatches: readonly DashDated[]
  aiUsage: readonly DashDated[]
}

export type Totals = {
  made: number
  spent: number
  kept: number
  jobs: number
  fees: number
  labor: number
  laborEstimated: boolean
  expenses: number
  flyerPay: number
  aiSpend: number
}

export type MonthPoint = Totals & {
  /** "YYYY-MM" */
  month: string
  /** "Jan" */
  label: string
  /** The month hasn't started yet (current year only): drawn empty, left out of running totals. */
  ahead: boolean
  /** Running totals through this month; null once `ahead`. */
  madeToDate: number | null
  keptToDate: number | null
}

/** Everything dated from `from` to `to`, inclusive. */
function slice(input: DashInput, from: string, to: string): Totals {
  const inRange = (d: string) => d >= from && d <= to
  const quotes = input.paidQuotes.filter((q) => inRange(q.paidOn))
  const jobs = input.doneJobs.filter((j) => inRange(j.doneOn))
  const s = summarizeMonth({
    acceptedQuotes: quotes,
    completedJobs: jobs,
    payouts: input.payouts,
    quotesById: input.quotesById,
    expenses: input.expenses.filter((e) => inRange(e.date)),
    flyerBatches: input.flyerBatches.filter((b) => inRange(b.date)),
    aiSpend: sum(input.aiUsage.filter((a) => inRange(a.date)), (a) => a.amount),
  })
  return {
    made: s.revenue,
    spent: round2(s.fees + s.labor + s.expenses + s.flyerPay + s.aiSpend),
    kept: s.profit,
    jobs: jobs.length,
    fees: s.fees,
    labor: s.labor,
    laborEstimated: s.laborEstimated,
    expenses: s.expenses,
    flyerPay: s.flyerPay,
    aiSpend: s.aiSpend,
  }
}

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()
const pad = (n: number) => String(n).padStart(2, "0")

/** The twelve months of the year, each summed like the Money page, with running totals. */
export function monthsOfYear(input: DashInput): MonthPoint[] {
  let made = 0
  let kept = 0
  return MONTH_SHORT.map((label, i) => {
    const month = `${input.year}-${pad(i + 1)}`
    const from = `${month}-01`
    const ahead = from > input.through
    const end = `${month}-${pad(lastDay(input.year, i + 1))}`
    const t = slice(input, from, end < input.through ? end : input.through)
    if (!ahead) {
      made = round2(made + t.made)
      kept = round2(kept + t.kept)
    }
    return { ...t, month, label, ahead, madeToDate: ahead ? null : made, keptToDate: ahead ? null : kept }
  })
}

/** Jan 1 through `through` of the year. */
export function yearToDate(input: DashInput): Totals {
  return slice(input, `${input.year}-01-01`, input.through)
}

/** The same stretch of the year before (Jan 1 through the same month and day). */
export function samePeriodLastYear(input: DashInput): Totals {
  const y = input.year - 1
  return slice(input, `${y}-01-01`, `${y}${input.through.slice(4)}`)
}

/** Change against a base, as a whole percent. Null when there is nothing to compare against. */
export function pctChange(now: number, before: number): number | null {
  if (!Number.isFinite(now) || !Number.isFinite(before) || before === 0) return null
  return Math.round(((now - before) / Math.abs(before)) * 100)
}

export type SpendPart = { key: string; label: string; amount: number; share: number }

const EXPENSE_LABEL: Record<string, string> = { fuel: "Fuel", equipment: "Equipment", supplies: "Supplies", ads: "Ads", other: "Other expenses" }

/** Where the year's spending went, biggest first. Zero parts are dropped. */
export function spendParts(input: DashInput, totals: Totals): SpendPart[] {
  const from = `${input.year}-01-01`
  const byCategory = new Map<string, number>()
  for (const e of input.expenses) {
    if (e.date < from || e.date > input.through) continue
    const key = e.category in EXPENSE_LABEL ? e.category : "other"
    byCategory.set(key, (byCategory.get(key) ?? 0) + (Number(e.amount) || 0))
  }
  const parts: Omit<SpendPart, "share">[] = [
    { key: "crew", label: totals.laborEstimated ? "Crew pay (part estimated)" : "Crew pay", amount: totals.labor },
    ...Array.from(byCategory.entries()).map(([key, amount]) => ({ key, label: EXPENSE_LABEL[key], amount: round2(amount) })),
    { key: "flyers", label: "Flyer pay", amount: totals.flyerPay },
    { key: "fees", label: "Card fees", amount: totals.fees },
    { key: "ai", label: "AI", amount: totals.aiSpend },
  ]
  const total = parts.reduce((s, p) => s + Math.max(0, p.amount), 0)
  return parts
    .filter((p) => p.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .map((p) => ({ ...p, share: total ? p.amount / total : 0 }))
}

export type MixPart = { key: string; label: string; count: number; share: number }

/**
 * Finished jobs by kind of work. `kindOf` names each job's kind (a service slug, or anything else for
 * the "other" pile); `order` lists the kinds that get their own slice, in display order. Kinds outside
 * `order` are pooled into one "Other" slice at the end.
 */
export function jobMix(
  jobs: readonly Pick<DashJob, "id">[],
  kindOf: (jobId: string) => string | null,
  order: readonly { key: string; label: string }[],
): MixPart[] {
  const counts = new Map<string, number>()
  let other = 0
  const known = new Set(order.map((o) => o.key))
  for (const j of jobs) {
    const k = kindOf(j.id)
    if (k && known.has(k)) counts.set(k, (counts.get(k) ?? 0) + 1)
    else other++
  }
  const total = jobs.length
  const parts = order.filter((o) => counts.has(o.key)).map((o) => ({ key: o.key, label: o.label, count: counts.get(o.key) ?? 0, share: total ? (counts.get(o.key) ?? 0) / total : 0 }))
  if (other) parts.push({ key: "other", label: "Other", count: other, share: total ? other / total : 0 })
  return parts
}

/** Axis ceiling and step for a 0-based money / count axis: the finest clean step that needs at most `maxSteps`. */
export function niceScale(max: number, maxSteps = 5): { max: number; step: number } {
  if (!(max > 0)) return { max: 1, step: 1 }
  for (let pow = Math.pow(10, Math.floor(Math.log10(max)) - 1); ; pow *= 10) {
    for (const m of [1, 2, 2.5, 5]) {
      const step = m * pow
      if (Math.ceil(max / step) <= maxSteps) return { max: Math.ceil(max / step) * step, step }
    }
  }
}

export type Bucket = { key: string; label: string; count: number; total: number }

/** "2026-10-05" → "Oct 5" */
export function shortDay(ymd: string): string {
  return `${MONTH_SHORT[Number(ymd.slice(5, 7)) - 1]} ${Number(ymd.slice(8, 10))}`
}

function mondayOf(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

/**
 * The last `weeks` Mon–Sun weeks ending with the week of `today`, oldest first, with how many dated
 * items fell in each and what they add up to. Empty weeks are kept (a gap is information).
 */
export function weeklyBuckets(items: readonly DashDated[], today: string, weeks = 12): Bucket[] {
  const last = new Date(`${mondayOf(today)}T12:00:00Z`)
  const out: Bucket[] = []
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(last)
    d.setUTCDate(d.getUTCDate() - i * 7)
    const key = d.toISOString().slice(0, 10)
    out.push({ key, label: shortDay(key), count: 0, total: 0 })
  }
  const byKey = new Map(out.map((b) => [b.key, b]))
  for (const it of items) {
    const b = byKey.get(mondayOf(it.date))
    if (!b) continue
    b.count++
    b.total = round2(b.total + (Number(it.amount) || 0))
  }
  return out
}

/** The last `months` calendar months ending with the month of `today`, oldest first. */
export function monthlyBuckets(items: readonly DashDated[], today: string, months = 12): Bucket[] {
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7))
  const out: Bucket[] = []
  for (let i = months - 1; i >= 0; i--) {
    const idx = y * 12 + (m - 1) - i
    const key = `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`
    out.push({ key, label: MONTH_SHORT[idx % 12], count: 0, total: 0 })
  }
  const byKey = new Map(out.map((b) => [b.key, b]))
  for (const it of items) {
    const b = byKey.get(it.date.slice(0, 7))
    if (!b) continue
    b.count++
    b.total = round2(b.total + (Number(it.amount) || 0))
  }
  return out
}
