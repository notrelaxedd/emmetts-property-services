import type * as React from "react"
import { ChevronDown, Landmark } from "lucide-react"
import { DeleteImportButton, ImportForm, MoneyInActions, MoneyOutActions, RecheckButton, UndoLineButton } from "@/components/admin/books/books-client"
import { dateTime } from "@/components/admin/inbox/format"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { PageHeader } from "@/components/ui/page-header"
import { Stat } from "@/components/ui/stat"
import { requireOwner } from "@/lib/auth/session"
import { loadMatchLabels, loadOwedQuotes, loadSiteRecords } from "@/lib/bank/load"
import { guessCategory } from "@/lib/bank/parse"
import type { BankSetAside, BankTransaction } from "@/lib/db/types"
import { check } from "@/lib/ops/types"
import { addDays } from "@/lib/scheduler/time"
import { requireSupabaseAdmin } from "@/lib/supabase/admin"
import { cn } from "@/lib/utils"
import { usd } from "../money/math"

export const dynamic = "force-dynamic"
// Importing a PDF statement waits on Claude to read it (app/admin/actions/books.ts importBankPdf).
export const maxDuration = 300
export const metadata = { title: "Books" }

const ASIDE_LABEL: Record<BankSetAside, string> = { crew_pay: "Crew pay", personal: "Personal / owner", transfer: "Transfer", other: "Other" }
const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" })
/** "2026-10-14" → "Oct 14, 2026" */
const day = (ymd: string) => dayFmt.format(new Date(`${ymd}T12:00:00Z`))
const cents = (n: number) => Math.round(n * 100)

async function load() {
  const db = requireSupabaseAdmin()
  const count = (status: BankTransaction["status"]) => db.from("bank_transactions").select("id", { count: "exact", head: true }).eq("status", status)
  const [newCount, matchedCount, asideCount, newRes, checkedRes, importsRes, firstRes, lastRes] = await Promise.all([
    count("new"),
    count("matched"),
    count("set_aside"),
    db.from("bank_transactions").select("*").eq("status", "new").order("date", { ascending: false }).limit(200),
    db.from("bank_transactions").select("*").neq("status", "new").order("matched_at", { ascending: false }).limit(60),
    db.from("bank_imports").select("*").order("created_at", { ascending: false }).limit(12),
    db.from("bank_transactions").select("date").order("date", { ascending: true }).limit(1),
    db.from("bank_transactions").select("date").order("date", { ascending: false }).limit(1),
  ])
  const num = (l: BankTransaction): BankTransaction => ({ ...l, amount: Number(l.amount) })
  const newLines = (check(newRes, "bank lines") ?? []).map(num)
  const checked = (check(checkedRes, "checked lines") ?? []).map(num)
  const first = (check(firstRes, "first bank day") ?? [])[0]?.date ?? null
  const last = (check(lastRes, "last bank day") ?? [])[0]?.date ?? null

  const [owed, labels, records] = await Promise.all([
    newLines.some((l) => l.amount > 0) ? loadOwedQuotes(db) : Promise.resolve([]),
    loadMatchLabels(db, checked.filter((l) => l.status === "matched").map((l) => l.id)),
    first && last ? loadSiteRecords(db, first, last) : Promise.resolve([]),
  ])
  // On the site but never seen at the bank: inside the days the statements cover, and not cash
  // (cash only reaches the bank as part of a deposit). The last few days may simply not have cleared yet.
  const missing = first && last ? records.filter((r) => r.method !== "cash" && r.date >= first && r.date <= addDays(last, -4)) : []

  return {
    counts: { new: newCount.count ?? 0, matched: matchedCount.count ?? 0, aside: asideCount.count ?? 0 },
    newLines,
    checked,
    labels,
    owed,
    missing,
    imports: check(importsRes, "imports") ?? [],
    range: first && last ? { first, last } : null,
  }
}

function Amount({ n }: { n: number }) {
  return <span className={cn("font-semibold tabular-nums", n < 0 ? "text-ink" : "text-brand-green-dark")}>{n > 0 ? `+${usd(n)}` : usd(n)}</span>
}

/** A section that stays closed until tapped. */
function Fold({ title, hint, children }: { title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <details className="group rounded-lg border border-ink/10 bg-white text-ink-body shadow-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg p-4 font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="size-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      {hint ? <p className="px-4 pb-3 text-sm text-ink-muted">{hint}</p> : null}
      <div className="pb-2">{children}</div>
    </details>
  )
}

/**
 * Books: import the bank's statements (PDF or CSV) and crosscheck every line against the site. Sure matches
 * (same amount, close date) are checked off on import; the rest wait under "Needs a look", where money
 * out becomes an expense in one tap and money in can mark an unpaid job paid.
 */
export default async function BooksPage() {
  await requireOwner()
  let data: Awaited<ReturnType<typeof load>> | null = null
  let error: string | null = null
  try {
    data = await load()
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Books"
        description={data?.range ? `Bank lines from ${day(data.range.first)} to ${day(data.range.last)}` : "Import a bank statement to check it against the site."}
        actions={data && data.counts.new > 0 ? <RecheckButton /> : null}
      />
      {error || !data ? (
        <EmptyState icon={Landmark} title="Couldn't load the books" description={error ?? undefined} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Needs a look" value={data.counts.new} hint="bank lines the site couldn't place" />
            <Stat label="Checked off" value={data.counts.matched} hint="matched to a payment or expense" />
            <Stat label="Set aside" value={data.counts.aside} hint="crew pay, personal, transfers" />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Import a statement</CardTitle>
              <CardDescription>
                Download a statement from your bank&rsquo;s website as a PDF (or as CSV, if your bank offers it), then pick the file here. Importing the same statement twice is
                safe: lines already here are skipped. A PDF is read by the site&rsquo;s AI and checked against the statement&rsquo;s ending balance. Only the date, description and
                amount of each line are saved.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ImportForm />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Needs a look{data.counts.new ? ` · ${data.counts.new}` : ""}</CardTitle>
              <CardDescription>
                Bank lines with no exact match on the site. Add money out as an expense, mark a job paid, or say what it was.
                {data.counts.new > data.newLines.length ? ` Showing the newest ${data.newLines.length}.` : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className={data.newLines.length ? "p-0 pb-2" : undefined}>
              {data.newLines.length ? (
                <ul className="divide-y divide-ink/10">
                  {data.newLines.map((l) => {
                    const owed = l.amount > 0 ? data.owed.filter((q) => cents(q.amount) === cents(l.amount)).slice(0, 3) : []
                    return (
                      <li key={l.id} className="grid gap-2 px-4 py-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-baseline gap-x-2">
                            <Amount n={l.amount} />
                            <span className="break-words text-sm text-ink">{l.description || "No description"}</span>
                          </p>
                          <p className="text-xs text-ink-muted">
                            {day(l.date)}
                            {l.amount > 0 ? (owed.length ? " · same amount as an unpaid job" : " · no payment on the site for this amount") : " · no expense on the site for this amount"}
                          </p>
                        </div>
                        {l.amount < 0 ? <MoneyOutActions lineId={l.id} guess={guessCategory(l.description)} /> : <MoneyInActions lineId={l.id} owed={owed.map((q) => ({ id: q.id, name: q.name }))} />}
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="text-sm text-ink-muted">{data.range ? "Nothing to look at. Every bank line is checked off or set aside." : "Nothing imported yet."}</p>
              )}
            </CardContent>
          </Card>

          <h2 className="pt-1 text-sm font-semibold uppercase tracking-wide text-ink-muted">Details</h2>

          <Fold
            title={`On the site, not at the bank${data.missing.length ? ` · ${data.missing.length}` : ""}`}
            hint="Card and check payments and expenses you logged that no bank line matches, inside the days your statements cover. Could be a different amount, a different account, or paid in cash."
          >
            {data.missing.length ? (
              <ul className="divide-y divide-ink/10">
                {data.missing.map((r) => (
                  <li key={`${r.kind}:${r.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                    <span className="min-w-0">
                      <span className="break-words font-medium text-ink">{r.label}</span>
                      <span className="block text-xs text-ink-muted">
                        {r.kind === "payment" ? "Payment" : "Expense"} · {day(r.date)}
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums text-ink">{usd(r.amounts[r.amounts.length - 1])}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 pb-2 text-sm text-ink-muted">Nothing missing.</p>
            )}
          </Fold>

          <Fold title="Recently checked" hint="The last 60 lines checked off or set aside. Undo puts a line back under Needs a look.">
            {data.checked.length ? (
              <ul className="divide-y divide-ink/10">
                {data.checked.map((l) => (
                  <li key={l.id} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                    <div className="min-w-0 text-sm">
                      <p className="flex flex-wrap items-baseline gap-x-2">
                        <Amount n={l.amount} />
                        <span className="break-words text-ink">{l.description || "No description"}</span>
                      </p>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                        {day(l.date)}
                        <Badge variant="outline">
                          {l.status === "set_aside" ? (l.set_aside_as ? ASIDE_LABEL[l.set_aside_as] : "Set aside") : (data.labels.get(l.id) ?? ["Matched"]).join(" + ")}
                        </Badge>
                        {l.matched_by === "auto" ? "matched automatically" : l.matched_at ? `by you, ${dateTime(l.matched_at)}` : ""}
                      </p>
                    </div>
                    <UndoLineButton lineId={l.id} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 pb-2 text-sm text-ink-muted">Nothing checked yet.</p>
            )}
          </Fold>

          <Fold title="Imported statements" hint="Remove one if you picked the wrong file.">
            {data.imports.length ? (
              <ul className="divide-y divide-ink/10">
                {data.imports.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                    <span className="min-w-0">
                      <span className="break-words font-medium text-ink">{i.filename || "Statement"}</span>
                      <span className="block text-xs text-ink-muted">
                        {dateTime(i.created_at)} · {i.row_count} lines, {i.new_count} new
                      </span>
                    </span>
                    <DeleteImportButton importId={i.id} label={i.filename || "this statement"} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 pb-2 text-sm text-ink-muted">No statements yet.</p>
            )}
          </Fold>
        </>
      )}
    </div>
  )
}
