import "server-only"
import { ChartPanel } from "@/components/admin/charts/chart-panel"
import { ColumnChart } from "@/components/admin/charts/column-chart"
import { SERIES } from "@/components/admin/charts/palette"
import { Stat } from "@/components/ui/stat"
import { monthlyBuckets } from "@/lib/dashboard/math"
import { addDays, localDate, zonedToUtc } from "@/lib/scheduler/time"
import { getSupabaseAdmin } from "@/lib/supabase/admin"

/**
 * The strip at the top of the Customers list: how many are on file, how many are new, how many are on
 * a round, and new customers per month for the last year. Renders nothing if its reads fail.
 */
export async function CustomerInsights() {
  const today = localDate(new Date())
  const yearAgo = zonedToUtc(`${Number(today.slice(0, 4)) - 1}${today.slice(4, 8)}01`, "00:00").toISOString()
  const monthAgo = zonedToUtc(addDays(today, -30), "00:00").toISOString()
  try {
    const db = getSupabaseAdmin()
    if (!db) return null
    const [total, fresh, lawns, drives, joined] = await Promise.all([
      db.from("customers").select("id", { count: "exact", head: true }),
      db.from("customers").select("id", { count: "exact", head: true }).gte("created_at", monthAgo),
      db.from("mow_customers").select("id", { count: "exact", head: true }).eq("active", true),
      db.from("snow_customers").select("id", { count: "exact", head: true }).eq("active", true),
      db.from("customers").select("created_at").gte("created_at", yearAgo).order("created_at").limit(5000),
    ])
    if (total.error || joined.error) return null
    const months = monthlyBuckets((joined.data ?? []).map((c) => ({ date: localDate(new Date(c.created_at)), amount: 0 })), today, 12)
    const yearTotal = months.reduce((n, m) => n + m.count, 0)
    return (
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Customers" value={(total.count ?? 0).toLocaleString("en-US")} hint="on file" />
          <Stat label="New" value={fresh.error ? "—" : (fresh.count ?? 0).toLocaleString("en-US")} hint="added in the last 30 days" />
          <Stat label="Mowing list" value={lawns.error ? "—" : (lawns.count ?? 0).toLocaleString("en-US")} hint="active lawns" />
          <Stat label="Snow list" value={drives.error ? "—" : (drives.count ?? 0).toLocaleString("en-US")} hint="active driveways" />
        </div>
        <ChartPanel
          title="New customers by month"
          note={`${yearTotal.toLocaleString("en-US")} added in the last 12 months`}
          table={{ head: ["Month", "New customers"], rows: months.map((m) => [`${m.label} ${m.key.slice(0, 4)}`, m.count]) }}
        >
          <ColumnChart
            label="New customers added each month for the last 12 months"
            unit="count"
            height={148}
            labels={months.map((m) => m.label)}
            series={[{ name: "New customers", color: SERIES[0], values: months.map((m) => m.count) }]}
          />
        </ChartPanel>
      </div>
    )
  } catch {
    return null
  }
}
