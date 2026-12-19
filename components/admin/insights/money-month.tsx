import { round2, usd, type MonthSummary, type WeekRow } from "@/app/admin/money/math"
import { BarList } from "@/components/admin/charts/bar-list"
import { ChartPanel } from "@/components/admin/charts/chart-panel"
import { ColumnChart } from "@/components/admin/charts/column-chart"
import { MONEY } from "@/components/admin/charts/palette"
import { shortDay } from "@/lib/dashboard/math"

const LABEL: Record<string, string> = { fuel: "Fuel", equipment: "Equipment", supplies: "Supplies", ads: "Ads", other: "Other expenses" }
const pct = (share: number) => (share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`)

/** The Money page's month in pictures: made vs. spent for each week, and where the spending went. */
export function MoneyMonthCharts({
  monthName,
  weeks,
  summary,
  expenses,
}: {
  monthName: string
  weeks: WeekRow[]
  summary: MonthSummary
  expenses: { category: string; amount: number }[]
}) {
  const spentOf = (w: WeekRow) => round2(w.fees + w.labor + w.expenses + w.flyerPay)
  const byCategory = new Map<string, number>()
  for (const e of expenses) {
    const key = e.category in LABEL ? e.category : "other"
    byCategory.set(key, (byCategory.get(key) ?? 0) + (Number(e.amount) || 0))
  }
  const parts = [
    { key: "crew", label: summary.laborEstimated ? "Crew pay (part estimated)" : "Crew pay", amount: summary.labor },
    ...Array.from(byCategory.entries()).map(([key, amount]) => ({ key, label: LABEL[key], amount: round2(amount) })),
    { key: "flyers", label: "Flyer pay", amount: summary.flyerPay },
    { key: "fees", label: "Card fees", amount: summary.fees },
    { key: "ai", label: "AI", amount: summary.aiSpend },
  ]
    .filter((p) => p.amount > 0)
    .sort((a, b) => b.amount - a.amount)
  const spent = parts.reduce((n, p) => n + p.amount, 0)
  if (!summary.revenue && !spent) return null

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <ChartPanel
        title="Week by week"
        note={`${monthName}, weeks starting Monday`}
        legend={[
          { label: "Made", color: MONEY.made },
          { label: "Spent", color: MONEY.spent },
        ]}
        table={{ head: ["Week of", "Made", "Spent", "Kept"], rows: weeks.map((w) => [shortDay(w.week), usd(w.revenue), usd(spentOf(w)), usd(w.profit)]) }}
      >
        <ColumnChart
          label={`Money made and spent each week of ${monthName}`}
          height={190}
          labels={weeks.map((w) => shortDay(w.week))}
          series={[
            { name: "Made", color: MONEY.made, values: weeks.map((w) => w.revenue) },
            { name: "Spent", color: MONEY.spent, values: weeks.map(spentOf) },
          ]}
        />
      </ChartPanel>
      <ChartPanel title="Where it went" note={`${usd(round2(spent))} spent in ${monthName}`}>
        {parts.length ? (
          <BarList color={MONEY.spent} rows={parts.map((p) => ({ key: p.key, label: p.label, value: p.amount, display: usd(p.amount), note: pct(spent ? p.amount / spent : 0) }))} />
        ) : (
          <p className="py-8 text-center text-sm text-ink-muted">Nothing spent yet this month.</p>
        )}
      </ChartPanel>
    </div>
  )
}
