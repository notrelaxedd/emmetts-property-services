import { describe, expect, it } from "vitest"
import type { MoneyQuote } from "@/app/admin/money/math"
import { jobMix, monthlyBuckets, monthsOfYear, niceScale, pctChange, samePeriodLastYear, spendParts, weeklyBuckets, yearToDate, type DashInput, type DashJob, type DashQuote } from "./math"

const quote = (id: string, price: number, fee: number, labor: number, paidOn: string): DashQuote => ({ id, price_total: price, fee_total: fee, labor_total: labor, accepted_at: `${paidOn}T16:00:00Z`, paidOn })
const job = (id: string, quoteId: string, doneOn: string): DashJob => ({ id, quote_id: quoteId, customer_name: "Ann", status: "done", start_at: null, completed_at: `${doneOn}T16:00:00Z`, doneOn })

const paidQuotes = [quote("q1", 100, 3, 40, "2026-03-10"), quote("q2", 200, 0, 60, "2026-03-28"), quote("q3", 150, 0, 50, "2026-06-02"), quote("p1", 80, 0, 30, "2025-03-05"), quote("p2", 500, 0, 100, "2025-11-20")]
const quotesById = new Map<string, MoneyQuote>(paidQuotes.map((q) => [q.id, q]))
const input: DashInput = {
  year: 2026,
  through: "2026-06-15",
  paidQuotes,
  doneJobs: [job("j1", "q1", "2026-03-10"), job("j2", "q2", "2026-03-29"), job("j3", "q3", "2026-06-01"), job("k1", "p1", "2025-03-05"), job("k2", "p2", "2025-11-20")],
  payouts: [{ job_id: "j1", amount: 45 }],
  quotesById,
  expenses: [
    { date: "2026-03-02", category: "fuel", amount: 20 },
    { date: "2026-06-03", category: "supplies", amount: 12.5 },
    { date: "2026-06-20", category: "fuel", amount: 99 },
    { date: "2025-03-01", category: "fuel", amount: 10 },
  ],
  flyerBatches: [{ date: "2026-03-15", amount: 10 }],
  aiUsage: [{ date: "2026-03-20", amount: 1.5 }],
}

describe("dashboard year math", () => {
  it("sums each month like the Money page and keeps running totals", () => {
    const months = monthsOfYear(input)
    expect(months).toHaveLength(12)
    const mar = months[2]
    // March: made 300; spent = fee 3 + crew (45 paid + 60 estimated) + fuel 20 + flyers 10 + AI 1.5
    expect(mar).toMatchObject({ month: "2026-03", label: "Mar", made: 300, spent: 139.5, kept: 160.5, jobs: 2, ahead: false, madeToDate: 300, keptToDate: 160.5 })
    // June stops at the 15th: the June 20 fuel is not counted yet.
    expect(months[5]).toMatchObject({ made: 150, spent: 62.5, kept: 87.5, madeToDate: 450, keptToDate: 248 })
    expect(months[6]).toMatchObject({ ahead: true, made: 0, madeToDate: null, keptToDate: null })
  })

  it("totals the year to date and the same stretch of last year", () => {
    expect(yearToDate(input)).toMatchObject({ made: 450, spent: 202, kept: 248, jobs: 3, labor: 155, laborEstimated: true })
    // Last year through June 15: the November job is outside the window.
    expect(samePeriodLastYear(input)).toMatchObject({ made: 80, spent: 40, kept: 40, jobs: 1 })
  })

  it("compares against a base only when there is one", () => {
    expect(pctChange(450, 80)).toBe(463)
    expect(pctChange(90, 100)).toBe(-10)
    expect(pctChange(50, 0)).toBeNull()
  })

  it("splits the spending, biggest first, without empty parts", () => {
    const parts = spendParts(input, yearToDate(input))
    expect(parts.map((p) => [p.key, p.amount])).toEqual([["crew", 155], ["fuel", 20], ["supplies", 12.5], ["flyers", 10], ["fees", 3], ["ai", 1.5]])
    expect(parts.reduce((s, p) => s + p.share, 0)).toBeCloseTo(1)
  })

  it("groups jobs by kind in the given order and pools the rest", () => {
    const kinds: Record<string, string | null> = { j1: "mow", j2: "leaf", j3: null }
    const mix = jobMix(input.doneJobs.slice(0, 3), (id) => kinds[id], [{ key: "leaf", label: "Leaves" }, { key: "mow", label: "Mowing" }, { key: "snow", label: "Snow" }])
    expect(mix.map((m) => [m.key, m.count])).toEqual([["leaf", 1], ["mow", 1], ["other", 1]])
  })

  it("picks clean axis steps", () => {
    expect(niceScale(22004)).toEqual({ max: 25000, step: 5000 })
    expect(niceScale(730)).toEqual({ max: 800, step: 200 })
    expect(niceScale(0)).toEqual({ max: 1, step: 1 })
  })

  it("buckets dated items by week and by month, keeping empty ones", () => {
    // 2026-12-19 is a Saturday; its week starts Mon Dec 14.
    const weeks = weeklyBuckets([{ date: "2026-12-14", amount: 40 }, { date: "2026-12-19", amount: 45 }, { date: "2026-12-06", amount: 50 }, { date: "2026-10-01", amount: 99 }], "2026-12-19", 3)
    expect(weeks).toEqual([
      { key: "2026-11-30", label: "Nov 30", count: 1, total: 50 },
      { key: "2026-12-07", label: "Dec 7", count: 0, total: 0 },
      { key: "2026-12-14", label: "Dec 14", count: 2, total: 85 },
    ])
    const months = monthlyBuckets([{ date: "2026-01-09", amount: 1 }, { date: "2025-12-30", amount: 1 }, { date: "2025-11-30", amount: 1 }], "2026-01-15", 2)
    expect(months.map((b) => [b.key, b.label, b.count])).toEqual([["2025-12", "Dec", 1], ["2026-01", "Jan", 1]])
  })
})
