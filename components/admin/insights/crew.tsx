import { usd } from "@/app/admin/money/math"
import { BarList } from "@/components/admin/charts/bar-list"
import { ChartPanel } from "@/components/admin/charts/chart-panel"
import { MONEY, SERIES } from "@/components/admin/charts/palette"
import type { EmployeeRow } from "@/components/admin/employees/employees-table"
import { Stat } from "@/components/ui/stat"

const hours = (h: number) => `${Number(h.toFixed(1))}h`

/** The strip at the top of the crew tab: who is on the schedule this week and what each is owed. */
export function CrewInsights({ rows }: { rows: EmployeeRow[] }) {
  const crew = rows.filter((r) => r.role === "crew")
  const working = crew.filter((r) => !r.paused)
  const totalHours = rows.reduce((n, r) => n + r.hoursThisWeek, 0)
  const totalOwed = rows.reduce((n, r) => n + r.cashOwed, 0)
  const byHours = rows.filter((r) => r.hoursThisWeek > 0).sort((a, b) => b.hoursThisWeek - a.hoursThisWeek)
  const byOwed = rows.filter((r) => r.cashOwed > 0).sort((a, b) => b.cashOwed - a.cashOwed)
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="On the crew" value={working.length} hint={crew.length > working.length ? `${crew.length - working.length} paused` : "all taking jobs"} />
        <Stat label="Hours this week" value={hours(totalHours)} hint="accepted jobs, Mon to Sun" />
        <Stat label="Cash owed" value={usd(totalOwed)} hint={byOwed.length ? `to ${byOwed.length} ${byOwed.length === 1 ? "person" : "people"}` : "everyone is paid up"} />
      </div>
      {byHours.length || byOwed.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          <ChartPanel title="Hours this week" note="Booked on accepted jobs">
            {byHours.length ? (
              <BarList color={SERIES[3]} rows={byHours.map((r) => ({ key: r.id, label: r.name, value: r.hoursThisWeek, display: hours(r.hoursThisWeek), note: `of ${r.maxHoursWeek}`, href: `/admin/employees/${r.id}` }))} />
            ) : (
              <p className="py-6 text-center text-sm text-ink-muted">Nobody is on a job this week yet.</p>
            )}
          </ChartPanel>
          <ChartPanel title="Cash owed" note="Unpaid payouts for finished jobs">
            {byOwed.length ? (
              <BarList color={MONEY.spent} rows={byOwed.map((r) => ({ key: r.id, label: r.name, value: r.cashOwed, display: usd(r.cashOwed), href: `/admin/employees/${r.id}` }))} />
            ) : (
              <p className="py-6 text-center text-sm text-ink-muted">Nothing owed. Every payout is marked paid.</p>
            )}
          </ChartPanel>
        </div>
      ) : null}
    </div>
  )
}
