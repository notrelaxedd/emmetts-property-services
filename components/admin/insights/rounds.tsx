import "server-only"
import { ChartPanel } from "@/components/admin/charts/chart-panel"
import { ColumnChart } from "@/components/admin/charts/column-chart"
import { SERIES } from "@/components/admin/charts/palette"
import { Stat } from "@/components/ui/stat"
import { weeklyBuckets } from "@/lib/dashboard/math"
import { addDays, localDate, weekStart, zonedToUtc } from "@/lib/scheduler/time"
import { getSupabaseAdmin } from "@/lib/supabase/admin"

const WEEKS = 12

export type RoundStat = { label: string; value: React.ReactNode; hint?: string }

/**
 * The strip at the top of the Mowing and Snow pages: four figures and the last twelve weeks of visits
 * (cuts or pushes) as columns. The chart reads its own rows and simply stays away if that read fails,
 * so the round itself always loads.
 */
export async function RoundInsights({
  kind,
  stats,
}: {
  kind: "mowing" | "snow"
  stats: RoundStat[]
}) {
  const today = localDate(new Date())
  const since = zonedToUtc(addDays(weekStart(today), -7 * (WEEKS - 1)), "00:00").toISOString()
  const noun = kind === "mowing" ? "Cuts" : "Pushes"
  let visits: { date: string; amount: number }[] | null = null
  try {
    const db = getSupabaseAdmin()
    if (db) {
      const res =
        kind === "mowing"
          ? await db.from("mow_cuts").select("cut_at,price").gte("cut_at", since).order("cut_at").limit(5000)
          : await db.from("snow_pushes").select("pushed_at,price").gte("pushed_at", since).order("pushed_at").limit(5000)
      if (!res.error) {
        visits = (res.data ?? []).map((r) => {
          const at = "cut_at" in r ? r.cut_at : r.pushed_at
          return { date: localDate(new Date(at)), amount: Number(r.price) || 0 }
        })
      }
    }
  } catch {
    visits = null
  }
  const weeks = visits ? weeklyBuckets(visits, today, WEEKS) : null
  const total = weeks?.reduce((n, w) => n + w.count, 0) ?? 0

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <div className="grid grid-cols-2 gap-3">
        {stats.map((s) => (
          <Stat key={s.label} label={s.label} value={s.value} hint={s.hint} />
        ))}
      </div>
      {weeks ? (
        <ChartPanel
          title={`${noun} by week`}
          note={`${total.toLocaleString("en-US")} in the last ${WEEKS} weeks`}
          table={{ head: ["Week of", noun, "Billed"], rows: weeks.map((w) => [w.label, w.count, `$${w.total.toFixed(2).replace(/\.00$/, "")}`]) }}
        >
          <ColumnChart
            label={`${noun} logged each week for the last ${WEEKS} weeks`}
            unit="count"
            height={148}
            labels={weeks.map((w) => w.label)}
            series={[{ name: noun, color: kind === "mowing" ? SERIES[0] : SERIES[1], values: weeks.map((w) => w.count) }]}
          />
        </ChartPanel>
      ) : null}
    </div>
  )
}
