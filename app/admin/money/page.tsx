import type * as React from "react"
import Link from "next/link"
import { ChevronDown, ChevronLeft, ChevronRight, Megaphone, Receipt, Wallet } from "lucide-react"
import { dateTime } from "@/components/admin/inbox/format"
import { DeleteJobButton } from "@/components/admin/money/delete-job-button"
import { ProfitEditor } from "@/components/admin/money/profit-editor"
import { MoneyMonthCharts } from "@/components/admin/insights/money-month"
import { ExpenseForm, ExpensesTable } from "@/components/admin/money/expenses"
import { PaidJobForm, type PaidJobCustomer } from "@/components/admin/money/paid-job-form"
import { CollectActions } from "@/components/admin/stages/collect-actions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { PageHeader } from "@/components/ui/page-header"
import { Stat } from "@/components/ui/stat"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { requireOwner } from "@/lib/auth/session"
import type { PaymentMethod } from "@/lib/db/types"
import { PAYMENT_METHOD_LABEL } from "@/lib/ops/payment-methods"
import { check } from "@/lib/ops/types"
import { localDate, zonedToUtc } from "@/lib/scheduler/time"
import { requireSupabaseAdmin } from "@/lib/supabase/admin"
import { cn } from "@/lib/utils"
import {
  monthLabel,
  monthRange,
  parseMonth,
  profitPerJob,
  profitPerWeek,
  round2,
  shiftMonth,
  summarizeMonth,
  sum,
  usd,
  type MoneyJob,
  type MoneyQuote,
} from "./math"

export const dynamic = "force-dynamic"
export const metadata = { title: "Money" }

type QuoteRow = MoneyQuote & { customer_id: string }
/** The DB row: the math module's `accepted_at` is "when the money came in", which is now `paid_at`. */
type PaidQuoteRow = Omit<QuoteRow, "accepted_at"> & { paid_at: string | null }
const toQuoteRow = (q: PaidQuoteRow): QuoteRow => ({ ...q, accepted_at: q.paid_at })

async function load(month: string) {
  const db = requireSupabaseAdmin()
  const { from, to } = monthRange(month)
  const fromIso = zonedToUtc(from, "00:00").toISOString()
  const toIso = zonedToUtc(to, "00:00").toISOString()
  const isCurrent = month === localDate(new Date()).slice(0, 7)

  // Revenue counts when the money arrives (`paid_at`): customers confirm by phone and pay after the job.
  const quoteCols = "id,customer_id,price_total,fee_total,labor_total,paid_at"
  // "*" so the page keeps loading on a database without the newest job columns (owners_working).
  const jobCols = "*"
  const [accepted, completed, expenses, ai, flyerBatches, customerList] = await Promise.all([
    db.from("quotes").select(quoteCols).gte("paid_at", fromIso).lt("paid_at", toIso),
    db.from("jobs").select(jobCols).eq("status", "done").gte("completed_at", fromIso).lt("completed_at", toIso),
    db.from("expenses").select("id,date,category,amount,note").gte("date", from).lt("date", to).order("date", { ascending: false }),
    isCurrent
      ? db.rpc("ai_spend_this_month")
      : db.from("ai_usage").select("est_cost").gte("created_at", fromIso).lt("created_at", toIso),
    db.from("flyer_batches").select("flyer_worker_id,handed_out_on,flyer_count,amount,paid_at").gte("handed_out_on", from).lt("handed_out_on", to),
    // For "Add a paid job".
    db.from("customers").select("id,name,address").order("name", { ascending: true }).limit(2000),
  ])
  for (const r of [accepted, completed, expenses, flyerBatches, customerList]) if (r.error) throw new Error(r.error.message)

  const acceptedQuotes = ((accepted.data ?? []) as PaidQuoteRow[]).map(toQuoteRow)
  const acceptedIds = acceptedQuotes.map((q) => q.id)
  const paidJobs = acceptedIds.length ? await db.from("jobs").select(jobCols).in("quote_id", acceptedIds) : { data: [], error: null }
  if (paidJobs.error) throw new Error(paidJobs.error.message)

  type JobRow = { id: string; quote_id: string | null; customer_id: string; status: string; start_at: string | null; completed_at: string | null; profit_override: number | null; owners_working: boolean | null }
  const completedRows = (completed.data ?? []) as JobRow[]
  const allJobs = new Map<string, JobRow>()
  for (const j of [...completedRows, ...((paidJobs.data ?? []) as JobRow[])]) allJobs.set(j.id, j)

  const quotesById = new Map<string, QuoteRow>(acceptedQuotes.map((q) => [q.id, q]))
  const missingQuotes = Array.from(new Set(Array.from(allJobs.values()).map((j) => j.quote_id).filter((q): q is string => !!q && !quotesById.has(q))))
  if (missingQuotes.length) {
    const more = await db.from("quotes").select(quoteCols).in("id", missingQuotes)
    if (more.error) throw new Error(more.error.message)
    for (const q of (more.data ?? []) as PaidQuoteRow[]) quotesById.set(q.id, toQuoteRow(q))
  }

  const jobIds = Array.from(allJobs.keys())
  const custIds = Array.from(new Set([...Array.from(allJobs.values()).map((j) => j.customer_id)]))
  const [payouts, customers] = await Promise.all([
    jobIds.length ? db.from("payouts").select("job_id,amount").in("job_id", jobIds) : Promise.resolve({ data: [], error: null }),
    custIds.length ? db.from("customers").select("id,name").in("id", custIds) : Promise.resolve({ data: [], error: null }),
  ])
  if (payouts.error) throw new Error(payouts.error.message)
  if (customers.error) throw new Error(customers.error.message)
  const custName = new Map(((customers.data ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name]))
  const toMoneyJob = (j: JobRow): MoneyJob => ({
    ...j,
    profit_override: j.profit_override === null || j.profit_override === undefined ? null : Number(j.profit_override),
    customer_name: custName.get(j.customer_id) ?? "Customer",
  })
  const payoutRows = ((payouts.data ?? []) as { job_id: string; amount: number }[]).map((p) => ({ job_id: p.job_id, amount: Number(p.amount) }))

  let aiSpend = 0
  if (!ai.error) {
    aiSpend = isCurrent
      ? Number(ai.data ?? 0) || 0
      : sum((ai.data ?? []) as { est_cost: number }[], (r) => r.est_cost)
  }

  const expenseRows = (expenses.data ?? []).map((e) => ({ ...e, amount: Number(e.amount) }))
  const batchRows = (flyerBatches.data ?? []).map((b) => ({ ...b, date: b.handed_out_on, amount: Number(b.amount), flyer_count: Number(b.flyer_count) }))
  const flyerWorkerIds = Array.from(new Set(batchRows.map((b) => b.flyer_worker_id)))
  const flyerWorkers = flyerWorkerIds.length
    ? await db.from("flyer_workers").select("id,name").in("id", flyerWorkerIds)
    : { data: [] as { id: string; name: string }[], error: null }
  if (flyerWorkers.error) throw new Error(flyerWorkers.error.message)
  const flyerByWorker = new Map<string, { id: string; name: string; flyers: number; amount: number; owed: number }>()
  for (const w of flyerWorkers.data ?? []) flyerByWorker.set(w.id, { id: w.id, name: w.name, flyers: 0, amount: 0, owed: 0 })
  for (const b of batchRows) {
    const w = flyerByWorker.get(b.flyer_worker_id)
    if (!w) continue
    w.flyers += b.flyer_count
    w.amount += b.amount
    if (!b.paid_at) w.owed += b.amount
  }
  const nums = (q: QuoteRow): QuoteRow => ({
    ...q,
    price_total: Number(q.price_total),
    fee_total: Number(q.fee_total),
    labor_total: Number(q.labor_total),
  })
  const quotesNum = new Map(Array.from(quotesById.values()).map((q) => [q.id, nums(q)]))
  const input = {
    acceptedQuotes: acceptedQuotes.map(nums),
    completedJobs: completedRows.map(toMoneyJob),
    payouts: payoutRows,
    quotesById: quotesNum,
    expenses: expenseRows,
    flyerBatches: batchRows,
  }
  return {
    summary: summarizeMonth({ ...input, aiSpend }),
    weeks: profitPerWeek({ month, ...input }),
    jobs: profitPerJob(Array.from(allJobs.values()).map(toMoneyJob), quotesNum, payoutRows),
    expenses: expenseRows,
    flyerWorkers: Array.from(flyerByWorker.values()).sort((a, b) => b.amount - a.amount),
    customers: (customerList.data ?? []) as PaidJobCustomer[],
    owed: await loadOwed(db),
    isCurrent,
  }
}

function Money({ n, className }: { n: number; className?: string }) {
  return <span className={cn("tabular-nums", n < 0 && "text-destructive", className)}>{usd(n)}</span>
}

/** A section under "Details" that stays closed until tapped. `flush` drops the padding for a table. */
function Fold({ title, hint, flush, children }: { title: string; hint?: React.ReactNode; flush?: boolean; children: React.ReactNode }) {
  return (
    <details className="group rounded-lg border border-ink/10 bg-white text-ink-body shadow-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg p-4 font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="size-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      {hint ? <p className="px-4 pb-3 text-sm text-ink-muted">{hint}</p> : null}
      <div className={flush ? "pb-2" : "px-4 pb-4"}>{children}</div>
    </details>
  )
}

type OwedRow = {
  quoteId: string
  name: string
  email: string | null
  amount: number
  method: PaymentMethod | null
  jobStatus: string | null
  doneAt: string | null
  startAt: string | null
}

/** Every confirmed quote not paid yet (what the inbox counts), minus cancelled jobs. Finished jobs first. */
async function loadOwed(db: ReturnType<typeof requireSupabaseAdmin>): Promise<OwedRow[]> {
  type Q = { id: string; customer_id: string; price_total: number; payment_method: PaymentMethod | null }
  type J = { quote_id: string | null; status: string; start_at: string | null; completed_at: string | null }
  const quotes = (check(
    await db.from("quotes").select("id,customer_id,price_total,payment_method").eq("status", "accepted").is("paid_at", null).order("created_at", { ascending: false }).limit(200),
    "owed quotes",
  ) ?? []) as Q[]
  if (!quotes.length) return []
  const [jobsRes, customersRes] = await Promise.all([
    db.from("jobs").select("quote_id,status,start_at,completed_at").in("quote_id", quotes.map((q) => q.id)),
    db.from("customers").select("id,name,email").in("id", Array.from(new Set(quotes.map((q) => q.customer_id)))),
  ])
  const jobByQuote = new Map<string, J>()
  for (const j of (check(jobsRes, "owed jobs") ?? []) as J[]) if (j.quote_id && !jobByQuote.has(j.quote_id)) jobByQuote.set(j.quote_id, j)
  const customer = new Map(((check(customersRes, "owed customers") ?? []) as { id: string; name: string; email: string | null }[]).map((c) => [c.id, c]))
  return quotes
    .map((quote) => ({ quote, job: jobByQuote.get(quote.id) ?? null }))
    .filter((r) => r.job?.status !== "cancelled")
    .sort((a, b) => {
      const ad = a.job?.status === "done" ? 0 : 1
      const bd = b.job?.status === "done" ? 0 : 1
      if (ad !== bd) return ad - bd
      if (ad === 0) return (b.job?.completed_at ?? "").localeCompare(a.job?.completed_at ?? "")
      return (a.job?.start_at ?? "9999").localeCompare(b.job?.start_at ?? "9999")
    })
    .map(({ quote, job }) => ({
      quoteId: quote.id,
      name: customer.get(quote.customer_id)?.name ?? "Customer",
      email: customer.get(quote.customer_id)?.email ?? null,
      amount: Number(quote.price_total),
      method: quote.payment_method,
      jobStatus: job?.status ?? null,
      doneAt: job?.completed_at ?? null,
      startAt: job?.start_at ?? null,
    }))
}

export default async function MoneyPage({ searchParams }: { searchParams: { month?: string } }) {
  await requireOwner()
  const month = parseMonth(searchParams.month)
  const today = localDate(new Date())
  let data: Awaited<ReturnType<typeof load>> | null = null
  let error: string | null = null
  try {
    data = await load(month)
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  const s = data?.summary
  const owedTotal = round2(sum(data?.owed ?? [], (r) => r.amount))
  // Everything that came out of the month's money: Made − Spent = Kept.
  const spent = s ? round2(s.fees + s.labor + s.expenses + s.flyerPay + s.aiSpend) : 0
  const spentParts = s
    ? (
        [
          [s.laborEstimated ? "crew (part estimated)" : "crew", s.labor],
          ["expenses", s.expenses],
          ["card fees", s.fees],
          ["flyers", s.flyerPay],
          ["AI", s.aiSpend],
        ] as const
      )
        .filter(([, n]) => n > 0)
        .map(([label, n]) => `${label} ${usd(n)}`)
    : []

  return (
    <div className="space-y-5">
      <PageHeader
        title="Money"
        description={monthLabel(month)}
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href={`/admin/money?month=${shiftMonth(month, -1)}`} aria-label="Previous month">
                <ChevronLeft /> Prev
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/admin/money">This month</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/admin/money?month=${shiftMonth(month, 1)}`} aria-label="Next month">
                Next <ChevronRight />
              </Link>
            </Button>
          </>
        }
      />
      {error || !data ? (
        <EmptyState icon={Wallet} title="Couldn't load the numbers" description={error ?? undefined} />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>
                Owed to you{data.owed.length ? <span className="tabular-nums"> · {usd(owedTotal)}</span> : null}
              </CardTitle>
              <CardDescription>Confirmed jobs not paid yet, finished ones first. Tap how they paid.</CardDescription>
            </CardHeader>
            <CardContent className={data.owed.length ? "p-0 pb-2" : undefined}>
              {data.owed.length ? (
                <ul className="divide-y divide-ink/10">
                  {data.owed.map((r) => (
                    <li key={r.quoteId} className="grid gap-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2">
                          <Link href={`/admin/quotes/${r.quoteId}`} className="font-semibold text-ink underline-offset-4 hover:underline">
                            {r.name}
                          </Link>
                          <span className="font-semibold tabular-nums text-ink">{usd(r.amount)}</span>
                          {r.method ? <Badge variant="outline">Said {PAYMENT_METHOD_LABEL[r.method].toLowerCase()}</Badge> : null}
                        </p>
                        <p className="text-xs text-ink-muted">
                          {r.jobStatus === "done"
                            ? `Done ${dateTime(r.doneAt)}`
                            : r.jobStatus === "in_progress"
                              ? "In progress"
                              : r.startAt
                                ? `Not done yet · on the calendar ${dateTime(r.startAt)}`
                                : "Not done yet · needs a day"}
                        </p>
                      </div>
                      <CollectActions quoteId={r.quoteId} customerName={r.name} amount={r.amount} email={r.email} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-muted">Nothing owed. Every confirmed job is paid.</p>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Made" value={usd(data.summary.revenue)} hint={`paid to you in ${monthLabel(month)}`} />
            <Stat label="Spent" value={usd(spent)} hint={spentParts.length ? spentParts.join(" · ") : "nothing yet"} />
            <Stat label="Kept" value={<Money n={data.summary.profit} />} hint="made minus spent" />
          </div>

          <MoneyMonthCharts monthName={monthLabel(month)} weeks={data.weeks} summary={data.summary} expenses={data.expenses} />

          <h2 className="pt-1 text-sm font-semibold uppercase tracking-wide text-ink-muted">Details</h2>

          <Fold
            title="Add a paid job"
            hint={
              <>
                A job that&rsquo;s already done and paid. It counts on the day you pick. New customer?{" "}
                <Link href="/admin/customers/new" className="font-medium text-ink underline underline-offset-4">
                  Add them
                </Link>{" "}
                first. Entered one twice? Delete it under Profit per job.
              </>
            }
          >
              <PaidJobForm today={today} defaultDate={month < today.slice(0, 7) ? `${month}-01` : today} customers={data.customers} />
          </Fold>

          <Fold
            title="Profit per job"
            hint="Jobs paid or completed this month. Labor marked “est.” uses the quote until payouts are logged."
            flush={data.jobs.length > 0}
          >
              {data.jobs.length === 0 ? (
                <EmptyState icon={Receipt} title="No jobs this month" description="Paid and completed jobs show up here." />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead className="hidden sm:table-cell">Status</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                      <TableHead className="hidden text-right md:table-cell">Fee</TableHead>
                      <TableHead className="text-right">Labor</TableHead>
                      <TableHead className="text-right">Profit</TableHead>
                      <TableHead className="w-10 text-right">
                        <span className="sr-only">Delete</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.jobs.map((j) => (
                      <TableRow key={j.job_id}>
                        <TableCell className="whitespace-nowrap">{j.date ?? "—"}</TableCell>
                        <TableCell className="font-medium text-ink">{j.customer_name}</TableCell>
                        <TableCell className="hidden sm:table-cell">
                          <Badge variant="outline">{j.status.replace("_", " ")}</Badge>
                        </TableCell>
                        <TableCell className="text-right"><Money n={j.price} /></TableCell>
                        <TableCell className="hidden text-right md:table-cell"><Money n={j.fee} /></TableCell>
                        <TableCell className="text-right">
                          <Money n={j.labor} />
                          {j.laborEstimated && j.labor > 0 ? <span className="ml-1 text-xs text-ink-muted">est.</span> : null}
                        </TableCell>
                        <TableCell className="text-right font-semibold">
                          {j.status === "done" ? (
                            <ProfitEditor jobId={j.job_id} profit={j.profit} edited={j.profitEdited} customerName={j.customer_name} />
                          ) : (
                            <Money n={j.profit} />
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <DeleteJobButton jobId={j.job_id} label={`${j.customer_name}'s ${usd(j.price)} job${j.date ? ` on ${j.date}` : ""}`} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
          </Fold>

          <Fold title="By week" hint="Mon–Sun weeks. AI spend is counted for the month only." flush>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Week of</TableHead>
                    <TableHead className="text-right">Revenue</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Fees</TableHead>
                    <TableHead className="text-right">Labor</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Expenses</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Flyers</TableHead>
                    <TableHead className="text-right">Profit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.weeks.map((w) => (
                    <TableRow key={w.week}>
                      <TableCell className="whitespace-nowrap">{w.week}</TableCell>
                      <TableCell className="text-right"><Money n={w.revenue} /></TableCell>
                      <TableCell className="hidden text-right sm:table-cell"><Money n={w.fees} /></TableCell>
                      <TableCell className="text-right"><Money n={w.labor} /></TableCell>
                      <TableCell className="hidden text-right sm:table-cell"><Money n={w.expenses} /></TableCell>
                      <TableCell className="hidden text-right sm:table-cell"><Money n={w.flyerPay} /></TableCell>
                      <TableCell className="text-right font-semibold"><Money n={w.profit} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell>Month</TableCell>
                    <TableCell className="text-right"><Money n={data.summary.revenue} /></TableCell>
                    <TableCell className="hidden text-right sm:table-cell"><Money n={data.summary.fees} /></TableCell>
                    <TableCell className="text-right"><Money n={data.summary.labor} /></TableCell>
                    <TableCell className="hidden text-right sm:table-cell"><Money n={data.summary.expenses} /></TableCell>
                    <TableCell className="hidden text-right sm:table-cell"><Money n={data.summary.flyerPay} /></TableCell>
                    <TableCell className="text-right font-semibold"><Money n={data.summary.profit + data.summary.aiSpend} /></TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
          </Fold>

          <Fold
            title="Flyer pay"
            hint={`Flyers handed out in ${monthLabel(month)}, counted when they go out whether or not you’ve paid yet.`}
            flush={data.flyerWorkers.length > 0}
          >
              {data.flyerWorkers.length === 0 ? (
                <EmptyState icon={Megaphone} title="No flyers this month" description="Batches logged on a flyer worker's page show up here." />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Flyer worker</TableHead>
                      <TableHead className="text-right">Flyers</TableHead>
                      <TableHead className="text-right">Pay</TableHead>
                      <TableHead className="text-right">Still owed</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.flyerWorkers.map((w) => (
                      <TableRow key={w.id}>
                        <TableCell>
                          <Link href={`/admin/employees/flyers/${w.id}`} className="font-medium text-ink underline-offset-4 hover:underline">
                            {w.name}
                          </Link>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{w.flyers.toLocaleString()}</TableCell>
                        <TableCell className="text-right"><Money n={round2(w.amount)} /></TableCell>
                        <TableCell className="text-right"><Money n={round2(w.owed)} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
          </Fold>

          <Fold title="Expenses" hint="Fuel, equipment, supplies, ads and anything else. Add one here.">
            <div className="space-y-4">
              <ExpenseForm defaultDate={today.slice(0, 7) === month ? today : `${month}-01`} />
              {data.expenses.length ? (
                <div className="-mx-4">
                  <ExpensesTable rows={data.expenses} />
                </div>
              ) : (
                <p className="text-sm text-ink-muted">No expenses logged for {monthLabel(month)}.</p>
              )}
            </div>
          </Fold>
        </>
      )}
    </div>
  )
}
