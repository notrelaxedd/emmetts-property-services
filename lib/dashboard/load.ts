/** Database reads for the owner console's dashboard. Server-side only (takes the admin client). */
import "server-only"
import { profitPerJob, type MoneyQuote } from "@/app/admin/money/math"
import { check, type Db } from "@/lib/ops/types"
import { addDays, localDate, zonedToUtc } from "@/lib/scheduler/time"
import {
  jobMix,
  monthsOfYear,
  samePeriodLastYear,
  spendParts,
  yearToDate,
  type DashInput,
  type DashJob,
  type DashQuote,
} from "./math"

const PAGE = 1000

/** Reads every row of a query, a page at a time (the API hands back at most 1,000 rows per call). Order by a unique key so pages don't overlap. */
async function all<T>(what: string, page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, maxPages = 20): Promise<T[]> {
  const rows: T[] = []
  for (let i = 0; i < maxPages; i++) {
    const got = check(await page(i * PAGE, (i + 1) * PAGE - 1), what) ?? []
    rows.push(...got)
    if (got.length < PAGE) break
  }
  return rows
}

function chunks<T>(items: T[], size = 150): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** The kinds of work that get their own slice on the job mix, in display order (color follows the kind). */
export const JOB_KINDS: readonly { key: string; label: string }[] = [
  { key: "lawn-mowing", label: "Mowing" },
  { key: "snow-removal", label: "Snow removal" },
  { key: "leaf-removal", label: "Leaf cleanup" },
  { key: "bush-trimming", label: "Bush trimming" },
  { key: "fall-cleanup", label: "Fall cleanup" },
  { key: "bed-cleanout", label: "Bed cleanouts" },
  { key: "edging", label: "Edging" },
]

type QuoteRow = { id: string; customer_id: string; price_total: number; fee_total: number; labor_total: number; paid_at: string | null }
type JobRow = { id: string; quote_id: string | null; customer_id: string; status: string; start_at: string | null; completed_at: string | null; profit_override: number | null; owners_working: boolean | null }

const toMoneyQuote = (q: QuoteRow): MoneyQuote => ({
  id: q.id,
  price_total: Number(q.price_total),
  fee_total: Number(q.fee_total),
  labor_total: Number(q.labor_total),
  // The Money page's "accepted_at" is when the money came in.
  accepted_at: q.paid_at,
})

export type RecentJob = {
  jobId: string
  quoteId: string | null
  date: string | null
  kind: string
  customer: string
  paid: boolean
  price: number
  profit: number
}

export type DashboardData = Awaited<ReturnType<typeof loadDashboard>>

/** A count that never fails the page: a table from a migration not applied yet just reads 0. */
async function safeCount(q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  try {
    const r = await q
    return r.error ? 0 : (r.count ?? 0)
  } catch {
    return 0
  }
}

export async function loadDashboard(db: Db, year: number, now: Date = new Date()) {
  const today = localDate(now)
  const thisYear = Number(today.slice(0, 4))
  const through = year === thisYear ? today : `${year}-12-31`
  // Two calendar years: the one shown, and the one before it to compare against.
  const from = `${year - 1}-01-01`
  const to = `${year + 1}-01-01`
  const fromIso = zonedToUtc(from, "00:00").toISOString()
  const toIso = zonedToUtc(to, "00:00").toISOString()

  const quoteCols = "id,customer_id,price_total,fee_total,labor_total,paid_at"
  const [paid, done, expenses, flyers, ai, services] = await Promise.all([
    all<QuoteRow>("paid quotes", (a, b) => db.from("quotes").select(quoteCols).gte("paid_at", fromIso).lt("paid_at", toIso).order("paid_at").order("id").range(a, b)),
    // "*" so the page keeps loading on a database without the newest job columns.
    all<JobRow>("done jobs", (a, b) => db.from("jobs").select("*").eq("status", "done").gte("completed_at", fromIso).lt("completed_at", toIso).order("completed_at").order("id").range(a, b)),
    all<{ date: string; category: string; amount: number }>("expenses", (a, b) => db.from("expenses").select("date,category,amount").gte("date", from).lt("date", to).order("date").order("id").range(a, b)),
    all<{ handed_out_on: string; amount: number }>("flyer batches", (a, b) => db.from("flyer_batches").select("handed_out_on,amount").gte("handed_out_on", from).lt("handed_out_on", to).order("handed_out_on").order("id").range(a, b)),
    all<{ created_at: string; est_cost: number }>("AI usage", (a, b) => db.from("ai_usage").select("created_at,est_cost").gte("created_at", fromIso).lt("created_at", toIso).order("created_at").order("id").range(a, b)),
    db.from("services").select("id,slug,name"),
  ])

  // Quotes behind the finished jobs that weren't paid inside the window (unpaid, or paid another year).
  const quotes = new Map<string, QuoteRow>(paid.map((q) => [q.id, q]))
  const missing = Array.from(new Set(done.map((j) => j.quote_id).filter((id): id is string => !!id && !quotes.has(id))))
  for (const part of chunks(missing)) {
    for (const q of check(await db.from("quotes").select(quoteCols).in("id", part), "job quotes") ?? []) quotes.set(q.id, q)
  }
  const payouts: { job_id: string; amount: number }[] = []
  for (const part of chunks(done.map((j) => j.id))) {
    for (const p of check(await db.from("payouts").select("job_id,amount").in("job_id", part), "payouts") ?? []) payouts.push({ job_id: p.job_id, amount: Number(p.amount) })
  }

  const yearStart = `${year}-01-01`
  const doneJobs: (DashJob & { customer_id: string })[] = done.map((j) => ({
    ...j,
    profit_override: j.profit_override === null || j.profit_override === undefined ? null : Number(j.profit_override),
    customer_name: "Customer",
    doneOn: localDate(new Date(j.completed_at as string)),
  }))
  const paidQuotes: DashQuote[] = paid.map((q) => ({ ...toMoneyQuote(q), paidOn: localDate(new Date(q.paid_at as string)) }))
  const quotesById = new Map(Array.from(quotes.values()).map((q) => [q.id, toMoneyQuote(q)]))

  const input: DashInput = {
    year,
    through,
    paidQuotes,
    doneJobs,
    payouts,
    quotesById,
    expenses: expenses.map((e) => ({ date: e.date, category: e.category, amount: Number(e.amount) })),
    flyerBatches: flyers.map((b) => ({ date: b.handed_out_on, amount: Number(b.amount) })),
    aiUsage: ai.map((a) => ({ date: localDate(new Date(a.created_at)), amount: Number(a.est_cost) })),
  }

  // What each of this year's jobs was: the first line of its quote.
  const yearJobs = doneJobs.filter((j) => j.doneOn >= yearStart && j.doneOn <= through)
  const yearQuoteIds = Array.from(new Set(yearJobs.map((j) => j.quote_id).filter((id): id is string => !!id)))
  const firstLine = new Map<string, { service_id: string | null; description: string; sort_order: number }>()
  for (const part of chunks(yearQuoteIds)) {
    const items = check(await db.from("quote_items").select("quote_id,service_id,description,sort_order").in("quote_id", part), "quote lines") ?? []
    for (const it of items) {
      const prev = firstLine.get(it.quote_id)
      if (!prev || it.sort_order < prev.sort_order) firstLine.set(it.quote_id, it)
    }
  }
  const serviceById = new Map((services.error ? [] : (services.data ?? [])).map((s) => [s.id, s]))
  const kindLabel = new Map(JOB_KINDS.map((k) => [k.key, k.label]))
  const slugOf = (j: Pick<DashJob, "quote_id">): string | null => {
    const line = j.quote_id ? firstLine.get(j.quote_id) : undefined
    return line?.service_id ? (serviceById.get(line.service_id)?.slug ?? null) : null
  }
  const nameOf = (j: Pick<DashJob, "quote_id">): string => {
    const line = j.quote_id ? firstLine.get(j.quote_id) : undefined
    const service = line?.service_id ? serviceById.get(line.service_id) : undefined
    if (service) return kindLabel.get(service.slug) ?? service.name.replace(/\s*\(.*\)\s*$/, "")
    return line?.description?.trim() || "Job"
  }
  const jobById = new Map(yearJobs.map((j) => [j.id, j]))

  // The newest finished jobs, with the customer's name and what was kept on each.
  const newest = [...yearJobs].sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? "")).slice(0, 8)
  const custIds = Array.from(new Set(newest.map((j) => j.customer_id)))
  const custName = new Map<string, string>()
  if (custIds.length) for (const c of check(await db.from("customers").select("id,name").in("id", custIds), "customers") ?? []) custName.set(c.id, c.name)
  const recent: RecentJob[] = profitPerJob(
    newest.map((j) => ({ ...j, customer_name: custName.get(j.customer_id) ?? "Customer" })),
    quotesById,
    payouts,
  ).map((r) => {
    const j = jobById.get(r.job_id)
    const q = j?.quote_id ? quotes.get(j.quote_id) : undefined
    return { jobId: r.job_id, quoteId: j?.quote_id ?? null, date: r.date, kind: j ? nameOf(j) : "Job", customer: r.customer_name, paid: !!q?.paid_at, price: r.price, profit: r.profit }
  })

  // Who paid the most this year.
  const paidBy = new Map<string, { total: number; jobs: number }>()
  for (const q of paid) {
    const on = localDate(new Date(q.paid_at as string))
    if (on < yearStart || on > through) continue
    const row = paidBy.get(q.customer_id) ?? { total: 0, jobs: 0 }
    row.total += Number(q.price_total) || 0
    row.jobs += 1
    paidBy.set(q.customer_id, row)
  }
  const topIds = Array.from(paidBy.entries()).sort((a, b) => b[1].total - a[1].total).slice(0, 6)
  const topNames = new Map<string, string>()
  if (topIds.length) for (const c of check(await db.from("customers").select("id,name").in("id", topIds.map(([id]) => id)), "top customers") ?? []) topNames.set(c.id, c.name)
  const topCustomers = topIds.map(([id, v]) => ({ id, name: topNames.get(id) ?? "Customer", total: Math.round(v.total * 100) / 100, jobs: v.jobs }))

  // Still to collect: confirmed quotes nobody has paid, minus cancelled jobs (what the Money page lists).
  const owedQuotes = check(await db.from("quotes").select("id,price_total").eq("status", "accepted").is("paid_at", null).limit(300), "owed quotes") ?? []
  const cancelled = new Set<string>()
  for (const part of chunks(owedQuotes.map((q) => q.id))) {
    for (const j of check(await db.from("jobs").select("quote_id,status").in("quote_id", part), "owed jobs") ?? []) if (j.status === "cancelled" && j.quote_id) cancelled.add(j.quote_id)
  }
  const owed = owedQuotes.filter((q) => !cancelled.has(q.id))

  const weekEnd = zonedToUtc(addDays(today, 7), "00:00").toISOString()
  const todayIso = zonedToUtc(today, "00:00").toISOString()
  const [customers, newCustomers, upcoming, lawns, drives] = await Promise.all([
    safeCount(db.from("customers").select("id", { count: "exact", head: true })),
    safeCount(db.from("customers").select("id", { count: "exact", head: true }).gte("created_at", zonedToUtc(yearStart, "00:00").toISOString()).lt("created_at", zonedToUtc(addDays(through, 1), "00:00").toISOString())),
    safeCount(db.from("jobs").select("id", { count: "exact", head: true }).gte("start_at", todayIso).lt("start_at", weekEnd).not("status", "in", "(cancelled,done)")),
    safeCount(db.from("mow_customers").select("id", { count: "exact", head: true }).eq("active", true)),
    safeCount(db.from("snow_customers").select("id", { count: "exact", head: true }).eq("active", true)),
  ])

  // The first year with money in it: how far back the year switcher goes.
  const first = await db.from("quotes").select("paid_at").not("paid_at", "is", null).order("paid_at", { ascending: true }).limit(1)
  const firstPaid = first.error ? null : (first.data?.[0]?.paid_at ?? null)
  const firstYear = firstPaid ? Math.min(thisYear, Number(localDate(new Date(firstPaid)).slice(0, 4))) : thisYear

  const totals = yearToDate(input)
  return {
    year,
    thisYear,
    firstYear,
    through,
    isCurrent: year === thisYear,
    months: monthsOfYear(input),
    totals,
    before: samePeriodLastYear(input),
    spend: spendParts(input, totals),
    mix: jobMix(yearJobs, (id) => slugOf(jobById.get(id) ?? { quote_id: null }), JOB_KINDS),
    recent,
    topCustomers,
    payingCustomers: paidBy.size,
    owed: { count: owed.length, total: owed.reduce((s, q) => s + (Number(q.price_total) || 0), 0) },
    customers,
    newCustomers,
    upcoming,
    lawns,
    drives,
  }
}
