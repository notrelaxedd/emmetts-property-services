import Link from "next/link"
import { redirect } from "next/navigation"
import { ArrowRight, CalendarCheck2, CalendarDays, CheckCircle2, HandCoins, LayoutDashboard, PiggyBank, Receipt, UserRound, Wallet } from "lucide-react"
import { BarList } from "@/components/admin/charts/bar-list"
import { ChartPanel } from "@/components/admin/charts/chart-panel"
import { ColumnChart } from "@/components/admin/charts/column-chart"
import { Donut } from "@/components/admin/charts/donut"
import { MONEY, OTHER, SERIES } from "@/components/admin/charts/palette"
import { TrendChart } from "@/components/admin/charts/trend-chart"
import { KpiTile, type Delta } from "@/components/admin/dashboard/kpi-tile"
import { Badge } from "@/components/ui/badge"
import { EmptyState } from "@/components/ui/empty-state"
import { requireOwner } from "@/lib/auth/session"
import { JOB_KINDS, loadDashboard, type DashboardData } from "@/lib/dashboard/load"
import { pctChange, shortDay } from "@/lib/dashboard/math"
import { localDate } from "@/lib/scheduler/time"
import { requireSupabaseAdmin } from "@/lib/supabase/admin"
import { cn } from "@/lib/utils"
import { usd } from "./money/math"

export const dynamic = "force-dynamic"
export const metadata = { title: "Dashboard" }

type Params = { stage?: string; id?: string; add?: string; year?: string }

const ID_RE = /^[0-9a-f-]{36}$/i

/** Where an old front-page link (`/admin?stage=<key>&id=<id>`) lives now that the stage row is gone. */
function oldStageHref({ stage, id, add }: Params): string | null {
  const one = typeof id === "string" && ID_RE.test(id) ? id : null
  switch (stage) {
    case "ads":
      return "/admin/ads"
    case "leads":
      return one ? `/admin/leads/${one}` : "/admin/schedule"
    case "quotes":
      return one ? `/admin/quotes/${one}` : "/admin/schedule"
    case "schedule":
      return "/admin/schedule"
    case "customers":
      if (one) return `/admin/customers/${one}`
      return add === "1" ? "/admin/customers/new" : "/admin/customers"
    case "money":
      return "/admin/money"
    case "crew":
      return "/admin/employees"
    case "fleet":
      return "/admin/fleet"
    case "autopilot":
      return "/admin/autopilot"
    default:
      return null
  }
}

const whole = (n: number) => usd(Math.round(n)).replace(/\.00$/, "")
const pct = (share: number) => (share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`)

/** Slice colors follow the kind of work, in the palette's fixed order; "Other" is the neutral. */
const KIND_COLOR = new Map(JOB_KINDS.map((k, i) => [k.key, SERIES[i]]))

function YearSwitch({ year, firstYear, thisYear }: { year: number; firstYear: number; thisYear: number }) {
  const years: number[] = []
  for (let y = Math.max(firstYear, thisYear - 3); y <= thisYear; y++) years.push(y)
  if (years.length < 2) return null
  return (
    <nav aria-label="Year" className="flex rounded-full border border-ink/15 bg-paper/70 p-0.5 text-sm backdrop-blur">
      {years.map((y) => (
        <Link
          key={y}
          href={y === thisYear ? "/admin" : `/admin?year=${y}`}
          aria-current={y === year ? "page" : undefined}
          className={cn("rounded-full px-3 py-1 font-semibold tabular-nums transition-colors", y === year ? "bg-sel text-sel-fg" : "text-ink-body hover:text-ink")}
        >
          {y}
        </Link>
      ))}
    </nav>
  )
}

/** A quick link in the header band: a figure, what it counts, and where it leads. */
function Glance({ href, icon: Icon, figure, label }: { href: string; icon: typeof Wallet; figure: string; label: string }) {
  return (
    <Link href={href} className="group flex items-center gap-2.5 rounded-lg border border-ink/10 bg-paper/60 px-3 py-2 backdrop-blur transition-colors hover:border-brand-green/60">
      <Icon className="size-4 shrink-0 text-brand-green-dark" aria-hidden="true" />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block font-heading text-base font-bold tabular-nums text-ink">{figure}</span>
        <span className="block truncate text-xs text-ink-muted">{label}</span>
      </span>
      <ArrowRight className="ml-1 size-3.5 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden="true" />
    </Link>
  )
}

function Dashboard({ d }: { d: DashboardData }) {
  const { totals: t, before: b, months } = d
  const shown = months.filter((m) => !m.ahead)
  const range = `Jan 1 to ${shortDay(d.through)}, ${d.year}`
  const against = d.isCurrent ? `vs. ${d.year - 1} to this date` : `vs. ${d.year - 1}`
  const none = `No ${d.year - 1} numbers to compare with`
  const delta = (now: number, was: number, upIsGood = true): Delta => ({ pct: pctChange(now, was), against, none, upIsGood })
  const margin = t.made > 0 ? Math.round((t.kept / t.made) * 100) : null
  const best = shown.reduce<(typeof shown)[number] | null>((top, m) => (m.kept > (top?.kept ?? 0) ? m : top), null)
  const labels = months.map((m) => m.label)
  // The biggest costs get a bar each; a long tail is pooled so the list stays short (the table has every line).
  const head = d.spend.length > 7 ? d.spend.slice(0, 6) : d.spend
  const tail = d.spend.slice(head.length)
  const spendRows = [
    ...head.map((s) => ({ key: s.key, label: s.label, value: s.amount, display: usd(s.amount), note: pct(s.share) })),
    ...(tail.length ? [{ key: "rest", label: "Everything else", value: tail.reduce((n, s) => n + s.amount, 0), display: usd(tail.reduce((n, s) => n + s.amount, 0)), note: pct(tail.reduce((n, s) => n + s.share, 0)) }] : []),
  ]

  return (
    <div className="space-y-4">
      {/* Header band */}
      <header className="console-panel relative overflow-hidden">
        <div className="console-stripes absolute inset-y-0 right-0 hidden w-[58%] md:block" aria-hidden="true" />
        <div className="relative flex flex-wrap items-end justify-between gap-x-6 gap-y-4 p-5 sm:p-6">
          <div className="min-w-0">
            <h1 className="ui-page-title text-3xl leading-none text-ink sm:text-4xl">Dashboard</h1>
            <p className="mt-2 text-sm text-ink-body">
              {d.isCurrent ? "Year to date" : "Full year"} <span className="text-ink-muted">·</span> {range}
            </p>
          </div>
          <YearSwitch year={d.year} firstYear={d.firstYear} thisYear={d.thisYear} />
        </div>
        <div className="relative grid gap-2 px-5 pb-5 sm:grid-cols-3 sm:px-6 sm:pb-6 lg:max-w-4xl">
          <Glance href="/admin/money" icon={HandCoins} figure={whole(d.owed.total)} label={d.owed.count ? `owed to you on ${d.owed.count} job${d.owed.count === 1 ? "" : "s"}` : "owed to you"} />
          <Glance href="/admin/schedule" icon={CalendarDays} figure={String(d.upcoming)} label={`job${d.upcoming === 1 ? "" : "s"} in the next 7 days`} />
          <Glance href="/admin/customers" icon={UserRound} figure={String(d.customers)} label={`customers (${d.newCustomers} new in ${d.year})`} />
        </div>
      </header>

      {/* Headline numbers */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[1.35fr_1fr_1fr_1fr]">
        <KpiTile
          lead
          icon={PiggyBank}
          label={`Kept in ${d.year}`}
          value={usd(t.kept)}
          delta={delta(t.kept, b.kept)}
          hint={margin === null ? "made minus spent" : `${margin}% of what you made`}
          color={MONEY.kept}
        />
        <KpiTile icon={Wallet} label="Made" value={whole(t.made)} delta={delta(t.made, b.made)} trend={shown.map((m) => m.made)} color={MONEY.made} />
        <KpiTile icon={Receipt} label="Spent" value={whole(t.spent)} delta={delta(t.spent, b.spent, false)} trend={shown.map((m) => m.spent)} color={MONEY.spent} />
        <KpiTile
          icon={CheckCircle2}
          label="Jobs done"
          value={t.jobs.toLocaleString("en-US")}
          delta={delta(t.jobs, b.jobs)}
          hint={t.jobs ? `${whole(t.made / t.jobs)} made per job` : undefined}
          color={SERIES[3]}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-12">
        <ChartPanel
          className="xl:col-span-7"
          title="Made and kept"
          note={`Running total, ${range}`}
          legend={[
            { label: "Made", color: MONEY.made, shape: "line" },
            { label: "Kept", color: MONEY.kept, shape: "line" },
          ]}
          table={{ head: ["Month", "Made to date", "Kept to date"], rows: shown.map((m) => [m.label, usd(m.madeToDate ?? 0), usd(m.keptToDate ?? 0)]) }}
        >
          <TrendChart
            label={`Running totals of money made and kept by month in ${d.year}`}
            labels={labels}
            series={[
              { name: "Made", color: MONEY.made, values: months.map((m) => m.madeToDate) },
              { name: "Kept", color: MONEY.kept, values: months.map((m) => m.keptToDate), area: true },
            ]}
          />
        </ChartPanel>

        <ChartPanel
          className="xl:col-span-5"
          center
          title="Job mix"
          note="Finished jobs by kind of work"
          table={{ head: ["Kind", "Jobs", "Share"], rows: d.mix.map((m) => [m.label, m.count, pct(m.share)]) }}
        >
          {d.mix.length ? (
            <Donut
              label={`Finished jobs by kind of work in ${d.year}`}
              total={t.jobs.toLocaleString("en-US")}
              caption="jobs done"
              parts={d.mix.map((m) => ({ key: m.key, label: m.label, value: m.count, color: KIND_COLOR.get(m.key) ?? OTHER }))}
            />
          ) : (
            <p className="py-10 text-center text-sm text-ink-muted">No finished jobs in {d.year} yet. Mark a job done on the Jobs page and it lands here.</p>
          )}
        </ChartPanel>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-12">
        <ChartPanel
          className="md:col-span-2 xl:col-span-5"
          title="Money in, money out"
          note="By month"
          legend={[
            { label: "Made", color: MONEY.made },
            { label: "Spent", color: MONEY.spent },
          ]}
          table={{ head: ["Month", "Made", "Spent", "Kept"], rows: shown.map((m) => [m.label, usd(m.made), usd(m.spent), usd(m.kept)]) }}
        >
          <ColumnChart
            label={`Money made and spent each month of ${d.year}`}
            labels={labels}
            dim={months.map((m) => m.ahead)}
            height={240}
            series={[
              { name: "Made", color: MONEY.made, values: months.map((m) => m.made) },
              { name: "Spent", color: MONEY.spent, values: months.map((m) => m.spent) },
            ]}
          />
          {best ? (
            <p className="mt-2 text-xs text-ink-muted">
              Best month so far: <span className="font-semibold text-ink">{best.label}</span>, {usd(best.kept)} kept.
            </p>
          ) : null}
        </ChartPanel>

        <ChartPanel
          className="xl:col-span-4"
          title="Where it went"
          note={`${whole(t.spent)} spent`}
          table={spendRows.length < d.spend.length ? { head: ["Cost", "Amount", "Share"], rows: d.spend.map((s) => [s.label, usd(s.amount), pct(s.share)]) } : undefined}
        >
          {spendRows.length ? (
            <BarList color={MONEY.spent} rows={spendRows} />
          ) : (
            <p className="py-10 text-center text-sm text-ink-muted">Nothing spent in {d.year} yet. Add fuel, equipment and supplies on the Money page.</p>
          )}
        </ChartPanel>

        <ChartPanel
          className="xl:col-span-3"
          title="Jobs by month"
          note="Finished jobs"
          table={{ head: ["Month", "Jobs"], rows: shown.map((m) => [m.label, m.jobs]) }}
        >
          <ColumnChart
            label={`Finished jobs each month of ${d.year}`}
            unit="count"
            labels={labels}
            dim={months.map((m) => m.ahead)}
            height={200}
            series={[{ name: "Jobs done", color: SERIES[3], values: months.map((m) => m.jobs) }]}
          />
          <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-md bg-ink/[0.05] px-2.5 py-2">
              <dt className="text-ink-muted">Lawns on the mowing list</dt>
              <dd className="mt-0.5 font-heading text-lg font-bold text-ink">
                <Link href="/admin/mowing" className="underline-offset-4 hover:underline">{d.lawns}</Link>
              </dd>
            </div>
            <div className="rounded-md bg-ink/[0.05] px-2.5 py-2">
              <dt className="text-ink-muted">Driveways on the snow list</dt>
              <dd className="mt-0.5 font-heading text-lg font-bold text-ink">
                <Link href="/admin/snow" className="underline-offset-4 hover:underline">{d.drives}</Link>
              </dd>
            </div>
          </dl>
        </ChartPanel>
      </div>

      <div className="grid gap-4 xl:grid-cols-12">
        <ChartPanel
          className="xl:col-span-7"
          title="Latest jobs"
          note="Newest finished jobs and what you kept on each"
          action={
            <Link href="/admin/money" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-green-dark hover:underline">
              All jobs <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          }
        >
          {d.recent.length ? (
            <div className="-mx-1 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-ink/10 text-left text-xs uppercase tracking-wide text-ink-muted">
                    <th scope="col" className="px-1 py-1.5 font-semibold">Date</th>
                    <th scope="col" className="px-1 py-1.5 font-semibold">Job</th>
                    <th scope="col" className="hidden px-1 py-1.5 font-semibold sm:table-cell">Customer</th>
                    <th scope="col" className="px-1 py-1.5 font-semibold">Money</th>
                    <th scope="col" className="px-1 py-1.5 text-right font-semibold">Kept</th>
                  </tr>
                </thead>
                <tbody>
                  {d.recent.map((j) => (
                    <tr key={j.jobId} className="border-b border-ink/[0.06] last:border-0">
                      <td className="whitespace-nowrap px-1 py-2 text-ink-muted">{j.date ? shortDay(j.date) : "—"}</td>
                      <td className="max-w-44 truncate px-1 py-2 font-medium text-ink">
                        {j.quoteId ? (
                          <Link href={`/admin/quotes/${j.quoteId}`} className="underline-offset-4 hover:underline">
                            {j.kind}
                          </Link>
                        ) : (
                          j.kind
                        )}
                      </td>
                      <td className="hidden max-w-40 truncate px-1 py-2 text-ink-body sm:table-cell">{j.customer}</td>
                      <td className="px-1 py-2">{j.paid ? <Badge variant="success">Paid</Badge> : <Badge variant="warning">Collect {whole(j.price)}</Badge>}</td>
                      <td className={cn("px-1 py-2 text-right font-semibold tabular-nums", j.profit < 0 ? "text-destructive" : "text-ink")}>{usd(j.profit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="py-10 text-center text-sm text-ink-muted">No finished jobs in {d.year} yet.</p>
          )}
        </ChartPanel>

        <ChartPanel className="xl:col-span-5" title="Top customers" note={`By money paid in ${d.year}, out of ${d.payingCustomers} who paid`}>
          {d.topCustomers.length ? (
            <BarList
              color={MONEY.made}
              rows={d.topCustomers.map((c) => ({ key: c.id, label: c.name, value: c.total, display: usd(c.total), note: `${c.jobs} job${c.jobs === 1 ? "" : "s"}`, href: `/admin/customers/${c.id}` }))}
            />
          ) : (
            <p className="py-10 text-center text-sm text-ink-muted">Nobody has paid in {d.year} yet. Payments marked on the Money page show up here.</p>
          )}
        </ChartPanel>
      </div>

      {/* The year in one line */}
      <footer className="console-panel flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-3.5">
        <dl className="flex flex-wrap items-center gap-x-8 gap-y-2 text-sm">
          {(
            [
              [CalendarCheck2, t.jobs.toLocaleString("en-US"), "jobs done"],
              [Wallet, usd(t.made), "made"],
              [Receipt, usd(t.spent), "spent"],
              [PiggyBank, usd(t.kept), "kept"],
            ] as const
          ).map(([Icon, figure, word]) => (
            <div key={word} className="flex items-baseline gap-2">
              <Icon className="size-4 self-center text-brand-green-dark" aria-hidden="true" />
              <dd className="font-heading text-lg font-bold tabular-nums text-ink">{figure}</dd>
              <dt className="text-xs uppercase tracking-wide text-ink-muted">{word}</dt>
            </div>
          ))}
        </dl>
        <p className="font-heading text-sm font-semibold italic text-brand-green-dark">Three seasons. One crew.</p>
      </footer>
    </div>
  )
}

/** The console opens on the dashboard. Links saved from the old front page still land on the matching full page. */
export default async function AdminHomePage({ searchParams }: { searchParams: Params }) {
  await requireOwner()
  const old = oldStageHref(searchParams)
  if (old) redirect(old)

  const thisYear = Number(localDate(new Date()).slice(0, 4))
  const asked = typeof searchParams.year === "string" && /^\d{4}$/.test(searchParams.year) ? Number(searchParams.year) : thisYear
  const year = Math.min(thisYear, Math.max(2020, asked))

  let data: DashboardData | null = null
  let error: string | null = null
  try {
    data = await loadDashboard(requireSupabaseAdmin(), year)
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  if (error || !data) {
    return (
      <div className="space-y-4">
        <h1 className="ui-page-title text-2xl text-ink">Dashboard</h1>
        <EmptyState icon={LayoutDashboard} title="Couldn't load the numbers" description={error ?? undefined} />
      </div>
    )
  }
  return <Dashboard d={data} />
}
